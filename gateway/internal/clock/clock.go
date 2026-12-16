// Learns the zone each camera's clock runs in, so every time it sends becomes UTC and every time
// sent to it is in its own clock. JT/T 808 fixes device clocks at GMT+8, but cameras are set by
// whoever installed them: to local time, to UTC, to the factory's zone. One setting for every
// camera puts some of them hours off, on the map and in every card search sent to them.
package clock

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	// Every zone in use is a whole number of quarter hours from UTC.
	step = 15 * time.Minute
	// A live report reaches the gateway within seconds. A reading further than this from a
	// quarter hour is a clock that has drifted or a report that waited, and says nothing.
	slack = 2 * time.Minute
	// UTC-12 to UTC+14 are the zones that exist.
	minOffset = -12 * time.Hour
	maxOffset = 14 * time.Hour
	// Readings in a row that must agree before an offset is taken or changed. A camera's
	// first report after it boots can carry a clock it has not set yet, and one wrong
	// reading would shift every later timestamp.
	agree = 3
)

// Book holds the offset learned for each camera. The zero of a camera is "not learned yet",
// and the caller's default zone stands for it until it is. A nil Book learns nothing.
type Book struct {
	path string
	mu   sync.Mutex
	cams map[string]*cam
}

type cam struct {
	offset    time.Duration
	known     bool
	candidate time.Duration
	seen      int
}

// Open reads the offsets kept at path, so a restart does not send every camera back to the
// default zone until it has reported a few times. An empty path keeps nothing on disk.
func Open(path string) (*Book, error) {
	b := &Book{path: path, cams: map[string]*cam{}}
	if path == "" {
		return b, nil
	}
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return b, nil
	}
	if err != nil {
		return nil, err
	}
	var saved map[string]int
	if err := json.Unmarshal(data, &saved); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	for ident, sec := range saved {
		b.cams[ident] = &cam{offset: time.Duration(sec) * time.Second, known: true}
	}
	return b, nil
}

// Loc is the zone ident's clock runs in, or def until the camera's offset is learned.
func (b *Book) Loc(ident string, def *time.Location) *time.Location {
	if b == nil {
		return def
	}
	b.mu.Lock()
	c := b.cams[ident]
	b.mu.Unlock()
	if c == nil || !c.known {
		return def
	}
	return zone(c.offset)
}

// Offset is what Loc answers for, for the log and the tests: false until it is learned.
func (b *Book) Offset(ident string) (time.Duration, bool) {
	if b == nil {
		return 0, false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if c := b.cams[ident]; c != nil && c.known {
		return c.offset, true
	}
	return 0, false
}

// Observe takes one live report: wall is what the camera's clock read, as if it were UTC, and
// received is when the gateway got it. Only a live report with a satellite fix is a reading:
// a backlog is late by design, and a camera without a fix has no source for its clock.
func (b *Book) Observe(ident string, wall, received time.Time) {
	if b == nil || wall.IsZero() {
		return
	}
	raw := wall.Sub(received)
	offset := raw.Round(step)
	if d := raw - offset; d > slack || d < -slack || offset < minOffset || offset > maxOffset {
		return
	}

	b.mu.Lock()
	c := b.cams[ident]
	if c == nil {
		c = &cam{}
		b.cams[ident] = c
	}
	if c.known && c.offset == offset {
		c.seen = 0
		b.mu.Unlock()
		return
	}
	if c.seen > 0 && c.candidate == offset {
		c.seen++
	} else {
		c.candidate, c.seen = offset, 1
	}
	if c.seen < agree {
		b.mu.Unlock()
		return
	}
	was, had := c.offset, c.known
	c.offset, c.known, c.seen = offset, true, 0
	// Saved under the lock: it happens once per change, and two saves cannot then land out of order.
	err := b.save(b.snapshot())
	b.mu.Unlock()

	attrs := []any{slog.String("ident", ident), slog.String("offset", zone(offset).String())}
	if had {
		attrs = append(attrs, slog.String("was", zone(was).String()))
	}
	slog.Info("camera clock learned", attrs...)
	if err != nil {
		slog.Warn("camera clocks not saved", slog.String("path", b.path), slog.Any("err", err))
	}
}

func (b *Book) snapshot() map[string]int {
	out := make(map[string]int, len(b.cams))
	for ident, c := range b.cams {
		if c.known {
			out[ident] = int(c.offset / time.Second)
		}
	}
	return out
}

// save writes beside the file and renames, so a crash mid-write leaves the last good copy.
func (b *Book) save(saved map[string]int) error {
	if b.path == "" {
		return nil
	}
	data, err := json.Marshal(saved)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(b.path), 0o755); err != nil {
		return err
	}
	tmp := b.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, b.path)
}

func zone(offset time.Duration) *time.Location {
	sign, d := "+", offset
	if d < 0 {
		sign, d = "-", -d
	}
	name := fmt.Sprintf("UTC%s%02d:%02d", sign, int(d/time.Hour), int(d%time.Hour/time.Minute))
	return time.FixedZone(name, int(offset/time.Second))
}
