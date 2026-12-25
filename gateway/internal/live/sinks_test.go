package live

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
)

// promptly is how long an answer may take that no slow ffmpeg may hold up; the server gives up
// after ten seconds.
const promptly = 3 * time.Second

// steady is a line of shell that takes 64 KB every 0.4 s until the gate opens, and keeps what
// it takes when it is the recording's.
func steady(gate string, keep bool) string {
	into := "/dev/null"
	if keep {
		into = "$last"
	}
	return `while dd bs=65536 count=1 iflag=fullblock of="$last.part" 2>/dev/null && [ -s "$last.part" ]; do ` +
		`cat "$last.part" >> "` + into + `"; [ -f "` + gate + `" ] || sleep 0.4; done; rm -f "$last.part"`
}

func newGate(t *testing.T) (path string, open func()) {
	t.Helper()
	path = filepath.Join(t.TempDir(), "gate")
	return path, func() { _ = os.WriteFile(path, []byte("go"), 0o600) }
}

// feedNumbered sends n numbered frames of size bytes, a key frame every fifteenth, and returns
// all of them as the recording has to hold them.
func (b *orderBench) feedNumbered(n, size int) []byte {
	b.t.Helper()
	var all bytes.Buffer
	for i := range n {
		f := make([]byte, size)
		copy(f, fmt.Sprintf("\x00\x00\x00\x01frame-%03d|", i))
		all.Write(f)
		if err := b.Feed("cam", 1, stream.CodecH264, f, i%15 == 0, b.at); err != nil {
			b.t.Fatal(err)
		}
		b.at += 66
	}
	return all.Bytes()
}

// handsOver requires a recording with exactly the frames in sent to reach the collector in time.
func (b *orderBench) handsOver(sent []byte, limit time.Duration) {
	b.t.Helper()
	select {
	case rec := <-b.kept:
		held, err := os.ReadFile(rec.Path)
		if err != nil {
			b.t.Fatal(err)
		}
		if !bytes.Equal(held, sent) {
			b.t.Fatalf("the recording holds %d of %d bytes, or not in order", len(held), len(sent))
		}
	case <-time.After(limit):
		b.t.Fatalf("no recording was handed over within %s", limit)
	}
}

func (b *orderBench) answersPromptly(want outcome) {
	b.t.Helper()
	started := time.Now()
	b.answers(want)
	if took := time.Since(started); took > promptly {
		b.t.Fatalf("the order was answered after %s, want under %s", took, promptly)
	}
}

// However the recording ended, a slow segmenter does not hold up the answer about it.
func TestASlowSegmenterDoesNotHoldUpAStopOrder(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, recording string
		want            outcome
		before          func(b *orderBench)
	}{
		{"the recording's ffmpeg has exited", exits, delivered, func(b *orderBench) { b.ends() }},
		{"the camera has redialled", keeps, delivered, func(b *orderBench) {
			go b.EndFeed("cam", 1)
			for b.Streaming("cam", 1) {
				time.Sleep(time.Millisecond)
			}
			b.feed(5, true)
		}},
		{"stop is pressed twice", keeps, nothing, func(b *orderBench) { b.answers(delivered) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			gate, open := newGate(t)
			b := newOrderBench(t, tc.recording, steady(gate, false))
			t.Cleanup(open)
			b.ArmRecord("cam", 1)
			b.feedNumbered(60, 60<<10)
			tc.before(b)
			b.answersPromptly(tc.want)
		})
	}
}

// A stop order leaves the recording to take its queue on its own: the camera's reader goes on,
// and the file still holds every frame accepted before the order.
func TestAStopOrderDoesNotHoldTheReaderBehindASlowRecording(t *testing.T) {
	t.Parallel()
	gate, open := newGate(t)
	b := newOrderBench(t, steady(gate, true), keeps)
	t.Cleanup(open)
	b.ArmRecord("cam", 1)
	sent := b.feedNumbered(queueBound+6, 60<<10)
	go func() { _, _ = b.Record("cam", 1, false) }()
	for deadline := time.Now().Add(promptly); b.Recording("cam", 1); time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Error("the order did not take the recording off the stream")
			break
		}
	}

	var longest time.Duration
	for i := range 10 {
		started := time.Now()
		if err := b.Feed("cam", 1, stream.CodecH264, make([]byte, 60<<10), i == 0, b.at); err != nil {
			t.Fatal(err)
		}
		b.at += 66
		longest = max(longest, time.Since(started))
	}
	if longest > queueWait+500*time.Millisecond {
		t.Errorf("one frame held the reader for %s, want at most %s", longest, queueWait)
	}
	open()
	b.handsOver(sent, 20*time.Second)
}

// Whatever becomes of the segmenter, the recording takes every frame accepted for it.
func TestARecordingKeepsItsFramesWhateverTheSegmenterDoes(t *testing.T) {
	t.Parallel()
	t.Run("the segmenter exits", func(t *testing.T) {
		t.Parallel()
		// A live failure finishes its recording; every frame accepted for that file
		// still reaches ffmpeg even after its failed segmenter is closed.
		gate, open := newGate(t)
		b := newOrderBench(t, keeps, `head -c 200000 > /dev/null; while [ ! -f "`+gate+`" ]; do sleep 0.05; done`)
		t.Cleanup(open)
		b.ArmRecord("cam", 1)
		sent := b.feedNumbered(60, 60<<10)
		open()
		b.handsOver(sent, 15*time.Second)
	})
	t.Run("the segmenter stalls and the stream ends", func(t *testing.T) {
		t.Parallel()
		b := newOrderBench(t, keeps, "exec sleep 60")
		b.ArmRecord("cam", 1)
		sent := b.feedNumbered(60, 60<<10)
		b.EndFeed("cam", 1)
		b.handsOver(sent, 15*time.Second)
	})
	t.Run("the gateway closes while the segmenter is slow", func(t *testing.T) {
		t.Parallel()
		gate, open := newGate(t)
		b := newOrderBench(t, keeps, steady(gate, false))
		t.Cleanup(open)
		b.ArmRecord("cam", 1)
		sent := b.feedNumbered(60, 120<<10)
		closed := make(chan struct{})
		go func() { _ = b.Close(); close(closed) }()
		b.handsOver(sent, promptly)
		open()
		select {
		case <-closed:
		case <-time.After(closeWait):
			t.Fatal("Close did not return once the segmenter was let go")
		}
	})
}

// A stopped recording whose ffmpeg pauses or is slow still gets every frame accepted for it,
// and its order is told that the file is unfinished when that takes longer than the server waits.
func TestAStoppedRecordingOutlastsAPauseOfItsFFmpeg(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, recording string
		frames          int
		want            outcome
	}{
		{"it pauses once", `dd bs=1000 count=200 iflag=fullblock of="$last" 2>/dev/null; sleep 2.5; cat >> "$last"`, 40, delivered},
		{"it starts late in the first second", `sleep 2.5; cat > "$last"`, 10, delivered},
		{"it is slow for longer than the server waits", `while dd bs=65536 count=1 iflag=fullblock of="$last.part" 2>/dev/null && ` +
			`[ -s "$last.part" ]; do cat "$last.part" >> "$last"; sleep 1.5; done; rm -f "$last.part"`, 10, unfinished},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			b := newOrderBench(t, tc.recording, keeps)
			b.ArmRecord("cam", 1)
			sent := b.feedNumbered(tc.frames, 60<<10)
			started := time.Now()
			rec, err := b.Record("cam", 1, false)
			if took := time.Since(started); took > stopAnswer+time.Second {
				t.Errorf("the order was answered after %s", took)
			}
			if tc.want == delivered && (rec == nil || err != nil) {
				t.Fatalf("answered %+v, %v, want the recording", rec, err)
			}
			if tc.want == unfinished && (rec != nil || !errors.Is(err, ErrStillWriting)) {
				t.Fatalf("answered %+v, %v, want a file still being written", rec, err)
			}
			b.handsOver(sent, 20*time.Second)
		})
	}
}

// A person can pause and resume while the stopped recording still holds frames. Two that do are
// the most a stream keeps, so a third start is refused until one has let go.
func TestARecordingIsRefusedOnlyBehindTwoStillWritten(t *testing.T) {
	t.Parallel()
	gate, open := newGate(t)
	b := newOrderBench(t, steady(gate, true), keeps)
	t.Cleanup(open)
	stop := func() {
		t.Helper()
		go func() { _, _ = b.Record("cam", 1, false) }()
		for deadline := time.Now().Add(promptly); b.Recording("cam", 1); time.Sleep(time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatal("the order did not take the recording off the stream")
			}
		}
	}
	b.ArmRecord("cam", 1)
	b.feedNumbered(30, 60<<10)
	stop()
	time.Sleep(time.Second) // The file is named after the second it starts in.
	if _, err := b.Record("cam", 1, true); err != nil {
		t.Fatalf("a resumed recording was refused: %v", err)
	}
	b.feedNumbered(30, 60<<10)
	stop()
	if _, err := b.Record("cam", 1, true); err == nil || b.Recording("cam", 1) {
		t.Fatalf("a third recording began beside two queues: %v", err)
	}
	open()
	for range 2 {
		select {
		case rec := <-b.kept:
			if want := int64(30 * 60 << 10); rec.SizeBytes != want {
				t.Errorf("%s holds %d of %d bytes", rec.Path, rec.SizeBytes, want)
			}
		case <-time.After(15 * time.Second):
			t.Fatal("a stopped recording was not handed over")
		}
	}
	if _, err := b.Record("cam", 1, true); err != nil {
		t.Fatal(err)
	}
}
