// The journal of what the gateway did not understand: unknown messages, unknown additions, bodies that would not decode.
// A new camera model is read out of this file, which is why it keeps the bytes rather than a count of them.
package rawlog

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"sort"
	"sync"
	"time"
)

// samples is how many times one unknown thing is written out in full. The first few carry
// everything a spec can be read from; the thousandth carries only disk.
const samples = 5

// maxBytes caps one line. A body longer than this is truncated and says so: the interesting
// part of an unknown message is its head, and a camera pushing a megabyte would fill a disk.
const maxBytes = 512

// maxKinds bounds the tally. Kinds and ids come off the wire, an alarm's id is two device
// bytes wide, and a sender inventing new ones would otherwise grow the map without end. Past
// the cap a new kind is counted under Overflow and written nowhere.
const maxKinds = 1024

// Entry is one kind of thing the gateway could not read, and how often it saw it.
type Entry struct {
	Kind  string    `json:"kind"`
	ID    string    `json:"id"`
	Count int       `json:"count"`
	First time.Time `json:"first"`
	Last  time.Time `json:"last"`
	// Sample is the first body seen under this id, in hex. It is what a person reads.
	Sample string `json:"sample,omitempty"`
	Ident  string `json:"ident,omitempty"`
}

// Log writes a line per unknown thing and keeps a tally of all of them. A nil *Log is a
// working one that records nothing, so the gateway needs no branch around every call.
type Log struct {
	mu   sync.Mutex
	file *os.File
	now  func() time.Time
	seen map[string]*Entry
	// overflow counts the notes that found the tally full.
	overflow int
}

// Open starts a journal at path, appending if it is already there. An empty path is the
// normal case — the journal exists for the days around a new camera model, not forever.
func Open(path string, now func() time.Time) (*Log, error) {
	l := &Log{now: now, seen: map[string]*Entry{}}
	if l.now == nil {
		l.now = time.Now
	}
	if path == "" {
		return l, nil
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, fmt.Errorf("raw log %s: %w", path, err)
	}
	l.file = f
	return l, nil
}

// Note records one thing the gateway did not understand. kind says what it was — a whole
// message, an addition inside a location report, a body that would not decode — and id is
// the number it came under.
func (l *Log) Note(kind, ident string, id uint32, body []byte) {
	if l == nil {
		return
	}
	at := l.now().UTC()
	key := fmt.Sprintf("%s/%#x", kind, id)

	l.mu.Lock()
	e, known := l.seen[key]
	if !known && len(l.seen) >= maxKinds {
		l.overflow++
		first := l.overflow == 1
		l.mu.Unlock()
		if first {
			slog.Warn("raw log is full: new kinds are counted, not kept", slog.Int("kinds", maxKinds))
		}
		return
	}
	if !known {
		e = &Entry{Kind: kind, ID: fmt.Sprintf("%#04x", id), First: at, Ident: ident}
		l.seen[key] = e
	}
	e.Count++
	e.Last = at
	dump := e.Count <= samples
	if e.Sample == "" {
		e.Sample = dumpHex(body)
	}
	count := e.Count
	l.mu.Unlock()

	if !dump {
		return
	}
	// Said out loud as well as written down: on the day a camera is first plugged in,
	// somebody is watching the log rather than reading a file.
	slog.Info("not understood",
		slog.String("kind", kind), slog.String("ident", ident),
		slog.String("id", fmt.Sprintf("%#04x", id)),
		slog.Int("bytes", len(body)), slog.Int("seen", count))
	l.write(map[string]any{
		"at": at, "kind": kind, "ident": ident,
		"id": fmt.Sprintf("%#04x", id), "len": len(body), "hex": dumpHex(body),
	})
}

// Seen is everything unrecognised so far, most frequent first. The control API hands this
// out: the question on the first day is "what is this camera sending that we drop".
func (l *Log) Seen() []Entry {
	if l == nil {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]Entry, 0, len(l.seen))
	for _, e := range l.seen {
		out = append(out, *e)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].ID < out[j].ID
	})
	return out
}

// Overflow is how many notes arrived after the tally reached maxKinds and were not kept.
func (l *Log) Overflow() int {
	if l == nil {
		return 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.overflow
}

func (l *Log) Close() error {
	if l == nil || l.file == nil {
		return nil
	}
	return l.file.Close()
}

func (l *Log) write(line map[string]any) {
	if l.file == nil {
		return
	}
	b, err := json.Marshal(line)
	if err != nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	_, _ = l.file.Write(append(b, '\n'))
}

func dumpHex(body []byte) string {
	if len(body) > maxBytes {
		return hex.EncodeToString(body[:maxBytes]) + "…"
	}
	return hex.EncodeToString(body)
}
