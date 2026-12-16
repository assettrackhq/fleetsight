// The journal has to keep the bytes of the first few of a kind and stop keeping them after that.
// A gateway that fills a disk on a chatty camera is worse than one that says nothing.
package rawlog

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var fixed = time.Date(2026, 9, 21, 10, 0, 0, 0, time.UTC)

func newLog(t *testing.T) (*Log, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "raw.jsonl")
	l, err := Open(path, func() time.Time { return fixed })
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { _ = l.Close() })
	return l, path
}

func lines(t *testing.T, path string) []map[string]any {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	defer f.Close()
	var out []map[string]any
	s := bufio.NewScanner(f)
	for s.Scan() {
		var line map[string]any
		if err := json.Unmarshal(s.Bytes(), &line); err != nil {
			t.Fatalf("line %q: %v", s.Text(), err)
		}
		out = append(out, line)
	}
	return out
}

func TestKeepsTheBytesOfSomethingNew(t *testing.T) {
	l, path := newLog(t)
	l.Note("message", "869951030000001", 0x0900, []byte{0xde, 0xad, 0xbe, 0xef})

	got := lines(t, path)
	if len(got) != 1 {
		t.Fatalf("want one line, got %d", len(got))
	}
	if got[0]["id"] != "0x0900" || got[0]["hex"] != "deadbeef" {
		t.Fatalf("the line does not carry the message: %v", got[0])
	}
	if got[0]["ident"] != "869951030000001" {
		t.Fatalf("which camera said it is missing: %v", got[0])
	}
}

func TestStopsWritingTheSameThingForever(t *testing.T) {
	l, path := newLog(t)
	for range 50 {
		l.Note("addition", "869951030000001", 0xe1, []byte{1})
	}
	if got := lines(t, path); len(got) != samples {
		t.Fatalf("want %d samples on disk, got %d", samples, len(got))
	}
	// The count keeps going after the samples stop: how often is the other half of the
	// question, and it is the half a summary can answer.
	seen := l.Seen()
	if len(seen) != 1 || seen[0].Count != 50 {
		t.Fatalf("the tally lost the rest: %+v", seen)
	}
}

func TestSortsTheNoisiestFirst(t *testing.T) {
	l, _ := newLog(t)
	l.Note("message", "1", 0x0900, nil)
	for range 3 {
		l.Note("addition", "1", 0xe5, []byte{2})
	}
	seen := l.Seen()
	if len(seen) != 2 || seen[0].ID != "0x00e5" || seen[1].ID != "0x0900" {
		t.Fatalf("want the frequent one first: %+v", seen)
	}
	if seen[0].Kind != "addition" || seen[0].Sample != "02" {
		t.Fatalf("the sample is not the bytes that arrived: %+v", seen[0])
	}
}

func TestTruncatesABodyNobodyWillReadInFull(t *testing.T) {
	l, path := newLog(t)
	l.Note("unreadable", "1", 0x0200, make([]byte, maxBytes*3))
	got := lines(t, path)
	hex, _ := got[0]["hex"].(string)
	if !strings.HasSuffix(hex, "…") || len(hex) != maxBytes*2+len("…") {
		t.Fatalf("a long body was not cut: %d chars", len(hex))
	}
	if got[0]["len"] != float64(maxBytes*3) {
		t.Fatalf("the true length is what says it was cut: %v", got[0]["len"])
	}
}

// A journal with nowhere to write is the normal deployment, and a nil one is what a test
// or a stripped-down build passes. Neither may panic.
func TestQuietWithoutAFile(t *testing.T) {
	l, err := Open("", nil)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	l.Note("message", "1", 0x0900, []byte{1})
	if seen := l.Seen(); len(seen) != 1 || seen[0].Count != 1 {
		t.Fatalf("the tally is kept even with no file: %+v", seen)
	}
	var none *Log
	none.Note("message", "1", 0x0900, nil)
	if none.Seen() != nil || none.Close() != nil {
		t.Fatal("a nil journal has to be a working one that records nothing")
	}
}

func TestTheTallyStopsGrowingAtItsCapAndCountsTheRest(t *testing.T) {
	l, _ := Open("", nil)
	for id := range uint32(maxKinds + 10) {
		l.Note("alarm", "1", id, nil)
	}
	if got := len(l.Seen()); got != maxKinds {
		t.Fatalf("tally holds %d kinds, cap is %d", got, maxKinds)
	}
	if got := l.Overflow(); got != 10 {
		t.Fatalf("overflow %d, want 10", got)
	}
	l.Note("alarm", "1", 0, nil)
	if l.Seen()[0].Count != 2 {
		t.Fatal("a kind already kept stopped counting once the tally was full")
	}
}
