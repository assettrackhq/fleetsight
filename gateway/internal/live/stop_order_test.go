package live

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
)

type outcome int

const (
	delivered outcome = iota
	nothing
	failed
	unfinished
)

const (
	keeps     = "cat > \"$last\""
	exits     = "head -c 50000 > \"$last\""
	stalls    = "head -c 50000 > \"$last\"; exec sleep 60"
	exitsBare = "head -c 50000 > /dev/null"
)

// orderBench is a server whose two ffmpegs, the recording's and the segmenter's, each run
// their own line of shell.
type orderBench struct {
	*Server
	t    *testing.T
	kept chan Recording
	at   uint64
}

func newOrderBench(t *testing.T, recording, segmenter string) *orderBench {
	t.Helper()
	ffmpeg := filepath.Join(t.TempDir(), "ffmpeg")
	if recording != "" {
		execstub.Write(t, ffmpeg, "#!/bin/sh\nfor a in \"$@\"; do last=\"$a\"; done\n"+
			"case \"$last\" in *.mp4) "+recording+" ;; *) "+segmenter+" ;; esac\n")
	}
	b := &orderBench{t: t, kept: make(chan Recording, 4)}
	b.Server = New(Options{
		Dir: t.TempDir(), FFmpeg: ffmpeg, Linger: time.Millisecond,
		Recorded: func(r Recording) { b.kept <- r },
	})
	t.Cleanup(func() {
		_ = b.Close()
		// The writer's goroutine removes its directory after the linger, once Close has
		// already returned; wait for that before t.TempDir removes the tree.
		waitRemoved(t, filepath.Join(b.opts.Dir, "cam", "1"))
	})
	return b
}

// feed sends n frames of 8 KB, 66 ms apart by the camera's clock; keys says whether every
// fifteenth, the first among them, is a key frame.
func (b *orderBench) feed(n int, keys bool) {
	b.t.Helper()
	for i := range n {
		if err := b.Feed("cam", 1, stream.CodecH264, make([]byte, 8<<10), keys && i%15 == 0, b.at); err != nil {
			b.t.Fatal(err)
		}
		b.at += 66
	}
}

// ends waits for the running recording to end without a stop order.
func (b *orderBench) ends() {
	b.t.Helper()
	for deadline := time.Now().Add(12 * time.Second); b.Recording("cam", 1); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			b.t.Fatal("the recording did not end")
		}
	}
}

// failsLive waits for the failed live writer to be removed. Recording stays true for its
// inherited arm, unlike ends, whose recorders have actually stopped running.
func (b *orderBench) failsLive() {
	b.t.Helper()
	for deadline := time.Now().Add(12 * time.Second); b.Streaming("cam", 1); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			b.t.Fatal("the live writer did not fail")
		}
	}
	if !b.Recording("cam", 1) {
		b.t.Fatal("the live failure did not leave a recording armed")
	}
}

// answers holds a stop order to what became of the file, and to a limited time.
func (b *orderBench) answers(want outcome) {
	b.t.Helper()
	started := time.Now()
	rec, err := b.Record("cam", 1, false)
	if took := time.Since(started); took > stopAnswer+time.Second {
		b.t.Errorf("the order was answered after %s", took)
	}
	switch want {
	case delivered:
		if err != nil || rec == nil {
			b.t.Fatalf("answered %+v, %v, want the recording", rec, err)
		}
		select {
		case got := <-b.kept:
			if got != *rec || got.SizeBytes == 0 {
				b.t.Fatalf("answered %+v, delivered %+v", *rec, got)
			}
		case <-time.After(3 * time.Second):
			b.t.Fatal("the recording was not delivered")
		}
	case nothing:
		if rec != nil || !errors.Is(err, ErrNothingToRecord) {
			b.t.Fatalf("answered %+v, %v, want nothing to record", rec, err)
		}
	case failed:
		if rec != nil || err == nil || errors.Is(err, ErrNothingToRecord) {
			b.t.Fatalf("answered %+v, %v, want a failure", rec, err)
		}
	case unfinished:
		if rec != nil || !errors.Is(err, ErrStillWriting) {
			b.t.Fatalf("answered %+v, %v, want a file still being written", rec, err)
		}
		return
	}
	select {
	case got := <-b.kept:
		b.t.Fatalf("delivered %+v beside the answer", got)
	case <-time.After(50 * time.Millisecond):
	}
}

// Every way a recording can end, and the answer a stop order gets for it.
func TestAStopOrderAnswersWhatBecameOfTheRecording(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name                 string
		recording, segmenter string
		want                 outcome
		end                  func(b *orderBench)
	}{
		{"the order ends it", keeps, keeps, delivered, func(b *orderBench) { b.feed(30, true) }},
		{"the order ends it in the first second", keeps, keeps, delivered, func(b *orderBench) { b.feed(5, true) }},
		{"its ffmpeg is killed after the order", keeps + "; exec sleep 60", keeps, unfinished, func(b *orderBench) { b.feed(30, true) }},
		{"its ffmpeg exits before the order", exits, keeps, delivered, func(b *orderBench) { b.feed(60, true); b.ends() }},
		{"its ffmpeg exits and leaves no file", exitsBare, keeps, failed, func(b *orderBench) { b.feed(60, true); b.ends() }},
		{"its ffmpeg stalls ahead of the order", stalls, keeps, unfinished, func(b *orderBench) { b.feed(40, true) }},
		{"its folder cannot be made", keeps, keeps, failed, func(b *orderBench) {
			if err := os.WriteFile(b.opts.recordDir(), nil, 0o600); err != nil {
				b.t.Fatal(err)
			}
			b.feed(30, true)
			b.ends()
		}},
		{"no ffmpeg can be started", "", "", failed, func(b *orderBench) { b.feed(30, true) }},
		{"the segmenter exits", keeps, exits, delivered, func(b *orderBench) { b.feed(60, true) }},
		{"the segmenter stalls ahead of the order", keeps, stalls, delivered, func(b *orderBench) { b.feed(40, true) }},
		{"the segmenter stalls and is given up on", keeps, stalls, delivered, func(b *orderBench) { b.feed(40, true); b.failsLive() }},
		{"the stream ends", keeps, keeps, delivered, func(b *orderBench) { b.feed(30, true); b.EndFeed("cam", 1) }},
		{"the stream ends and its file takes a while", keeps + "; sleep 1", keeps, delivered, func(b *orderBench) { b.feed(30, true); b.EndFeed("cam", 1) }},
		{"the camera redials", keeps + "; sleep 1", keeps, delivered, func(b *orderBench) {
			b.feed(30, true)
			b.EndFeed("cam", 1)
			b.feed(30, true)
		}},
		{"the gateway closes", keeps, keeps, delivered, func(b *orderBench) { b.feed(30, true); _ = b.Close() }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			b := newOrderBench(t, tc.recording, tc.segmenter)
			b.ArmRecord("cam", 1)
			tc.end(b)
			b.answers(tc.want)
			if tc.want == unfinished {
				// The next order is told what became of the file.
				b.answers(delivered)
			}
			b.answers(nothing)
		})
	}
}

func TestAStopOrderWithNothingRecordedSaysSo(t *testing.T) {
	t.Parallel()
	t.Run("no stream", func(t *testing.T) {
		t.Parallel()
		newOrderBench(t, keeps, keeps).answers(nothing)
	})
	// The segmenter is kept, not stalled: nothing is recording, so the answer a stop order
	// gets cannot come from it, and a stalled one only makes Close wait out its drain.
	t.Run("nobody pressed record", func(t *testing.T) {
		t.Parallel()
		b := newOrderBench(t, keeps, keeps)
		b.feed(40, true)
		b.answers(nothing)
	})
	// The queued stop control is handed back when the stalled segmenter's pipe write
	// reaches feedWait, and it must still recover with nothing to record. The gate lets the
	// test release the segmenter after that assertion, so Close does not also wait out
	// segmenterWait for a process that never exits on its own.
	t.Run("nobody pressed record while the segmenter stalls", func(t *testing.T) {
		t.Parallel()
		gate := filepath.Join(t.TempDir(), "gate")
		release := func() { _ = os.WriteFile(gate, []byte("go"), 0o644) }
		stalled := `head -c 50000 > "$last"; while [ ! -f "` + gate + `" ]; do sleep 0.01; done`
		b := newOrderBench(t, keeps, stalled)
		// Cleanup releases the stalled segmenter before newOrderBench's Close waits for it.
		t.Cleanup(release)
		b.feed(40, true)
		b.answers(nothing)
	})
	t.Run("no key frame came", func(t *testing.T) {
		t.Parallel()
		b := newOrderBench(t, keeps, keeps)
		b.feed(30, true)
		if _, err := b.Record("cam", 1, true); err != nil {
			t.Fatal(err)
		}
		b.feed(10, false)
		b.answers(nothing)
	})
}

// Simultaneous stop orders on an unfinished recording: one claims the outcome and waits
// for the completed file, while the other is answered at once that there is nothing left.
func TestSimultaneousStopOrdersClaimOneOutcome(t *testing.T) {
	t.Parallel()
	gate := filepath.Join(t.TempDir(), "gate")
	release := func() { _ = os.WriteFile(gate, []byte("go"), 0o644) }
	recording := `cat > "$last"; while [ ! -f "` + gate + `" ]; do sleep 0.01; done`
	b := newOrderBench(t, recording, keeps)
	// Cleanup releases the unfinished ffmpeg before newOrderBench's Close waits for it.
	t.Cleanup(release)
	b.ArmRecord("cam", 1)
	b.feed(30, true)

	type answer struct {
		rec *Recording
		err error
	}
	start := make(chan struct{})
	answers := make(chan answer, 2)
	for range 2 {
		go func() {
			<-start
			rec, err := b.Record("cam", 1, false)
			answers <- answer{rec, err}
		}()
	}
	close(start)

	// The losing order does not await the recording: it answers while the file is still open.
	select {
	case got := <-answers:
		if got.rec != nil || !errors.Is(got.err, ErrNothingToRecord) {
			t.Fatalf("an order that lost the claim answered %+v, %v, want nothing to record", got.rec, got.err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no stop order was answered while the recording was unfinished")
	}

	release()
	select {
	case got := <-answers:
		if got.err != nil || got.rec == nil {
			t.Fatalf("the winning order answered %+v, %v, want the completed recording", got.rec, got.err)
		}
		select {
		case delivered := <-b.kept:
			if delivered != *got.rec {
				t.Fatalf("answered %+v, delivered %+v", *got.rec, delivered)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("the winning order's recording was not delivered")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the winning stop order was not answered after the recording finished")
	}
}

// A recording nobody stopped does not answer for the one after it.
func TestAStopOrderAnswersForTheNewestRecording(t *testing.T) {
	t.Parallel()
	b := newOrderBench(t, exits, keeps)
	b.ArmRecord("cam", 1)
	b.feed(60, true)
	b.ends()
	first := <-b.kept
	time.Sleep(time.Second) // The file is named after the second it starts in.
	if _, err := b.Record("cam", 1, true); err != nil {
		t.Fatal(err)
	}
	b.feed(5, true)
	rec, err := b.Record("cam", 1, false)
	if err != nil || rec.Path == first.Path {
		t.Fatalf("answered %+v, %v, want the second recording", rec, err)
	}
	<-b.kept
	b.answers(nothing)
}

// The end of a card pull is its stop order, and a pull is ended only by its own.
func TestAnEndedPullAnswersOnlyItsOwnOrder(t *testing.T) {
	t.Parallel()
	b := newOrderBench(t, keeps, keeps)
	b.ArmPull("cam", 1, Arm{RequestID: "pull"})
	b.feed(30, true)
	b.EndFeed("cam", 1)
	b.EndPull("cam", 1, "another")
	if b.latest[chanKey("cam", 1)].latest.Load().answered.Load() {
		t.Fatal("another pull's order took the answer")
	}
	b.EndPull("cam", 1, "pull")
	if rec := <-b.kept; rec.RequestID != "pull" {
		t.Fatalf("delivered %+v", rec)
	}
	b.answers(nothing)
}
