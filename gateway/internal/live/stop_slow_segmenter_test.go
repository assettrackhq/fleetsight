package live_test

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
	"github.com/assettrackhq/routly/gateway/internal/live"
)

const (
	slowStopLimit = 3 * time.Second
	slowFrameSize = 60 << 10
	slowFrames    = 60
)

// slowSteadySegmenter is a stand-in ffmpeg: its recording branch keeps everything fed to it
// at once, while its segmenter branch takes 64 KB every 0.4 s until the release file appears.
// It touches done once it has reached EOF, so a test can tell it took every byte.
type slowSteadySegmenter struct {
	srv       *live.Server
	kept      chan live.Recording
	segmented string
	started   string
	release   string
	done      string
}

func newSlowSteadySegmenter(t *testing.T) *slowSteadySegmenter {
	t.Helper()
	dir := t.TempDir()
	ffmpeg := filepath.Join(dir, "ffmpeg")
	segmented := filepath.Join(dir, "segmented.h264")
	started := filepath.Join(dir, "started")
	release := filepath.Join(dir, "release")
	done := filepath.Join(dir, "done")
	script := "#!/bin/sh\n" +
		"for a in \"$@\"; do last=\"$a\"; done\n" +
		"case \"$last\" in\n" +
		"*.mp4) cat > \"$last\" ;;\n" +
		"*)\n" +
		"  : > \"" + segmented + "\"\n" +
		"  touch \"" + started + "\"\n" +
		"  while dd bs=65536 count=1 iflag=fullblock of=\"$last.part\" 2>/dev/null && [ -s \"$last.part\" ]; do\n" +
		"    cat \"$last.part\" >> \"" + segmented + "\"\n" +
		"    if [ ! -f \"" + release + "\" ]; then sleep 0.4; fi\n" +
		"  done\n" +
		"  touch \"" + done + "\"\n" +
		"  ;;\n" +
		"esac\n"
	execstub.Write(t, ffmpeg, script)
	kept := make(chan live.Recording, 1)
	liveDir := t.TempDir()
	srv := live.New(live.Options{
		Dir: liveDir, FFmpeg: ffmpeg, Linger: time.Millisecond,
		Recorded: func(r live.Recording) { kept <- r },
	})
	t.Cleanup(func() {
		_ = srv.Close()
		waitGone(t, filepath.Join(liveDir, "cam", "1"))
	})
	return &slowSteadySegmenter{srv: srv, kept: kept, segmented: segmented, started: started, release: release, done: done}
}

func (b *slowSteadySegmenter) feed(t *testing.T) []byte {
	t.Helper()
	b.srv.ArmRecord("cam", 1)
	var sent bytes.Buffer
	for i := range slowFrames {
		frame := make([]byte, slowFrameSize)
		copy(frame, []byte{0, 0, 0, 1})
		copy(frame[4:], fmt.Sprintf("frame-%03d|", i))
		sent.Write(frame)
		if err := b.srv.Feed("cam", 1, stream.CodecH264, frame, i%15 == 0, uint64(i)*66); err != nil {
			t.Fatal(err)
		}
	}
	return sent.Bytes()
}

type slowStopAnswer struct {
	rec  *live.Recording
	err  error
	took time.Duration
}

// stop orders a stop and waits for its answer, failing if it never comes even after the
// segmenter is let go.
func (b *slowSteadySegmenter) stop(t *testing.T) slowStopAnswer {
	t.Helper()
	started := time.Now()
	answers := make(chan slowStopAnswer, 1)
	go func() {
		rec, err := b.srv.Record("cam", 1, false)
		answers <- slowStopAnswer{rec: rec, err: err, took: time.Since(started)}
	}()
	select {
	case got := <-answers:
		return got
	case <-time.After(30 * time.Second):
		b.releaseSegmenter()
		t.Fatal("the stop order was not answered within 30 s")
		return slowStopAnswer{}
	}
}

func (b *slowSteadySegmenter) releaseSegmenter() {
	_ = os.WriteFile(b.release, []byte("go"), 0o644)
}

// waitSegmenterStarted waits for the stand-in segmenter to have started reading, which says
// the writer has its frame rate and both ffmpegs running before the order is placed.
func (b *slowSteadySegmenter) waitSegmenterStarted(t *testing.T) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		if _, err := os.Stat(b.started); err == nil {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the segmenter did not start")
		}
		time.Sleep(time.Millisecond)
	}
}

// checkRecording requires the answered file to hold every frame accepted before stop and to
// have been handed to the collector.
func (b *slowSteadySegmenter) checkRecording(t *testing.T, got slowStopAnswer, sent []byte) {
	t.Helper()
	if got.err != nil {
		t.Fatalf("stop: %v", got.err)
	}
	if got.rec == nil {
		t.Fatal("stop answered no recording")
	}
	if got.took > slowStopLimit {
		t.Errorf("the stop order was answered after %s, want well inside 10 s (limit %s)", got.took, slowStopLimit)
	}
	held, err := os.ReadFile(got.rec.Path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(held, sent) {
		t.Errorf("the recording holds %d of %d bytes, or not in order", len(held), len(sent))
	}
	select {
	case delivered := <-b.kept:
		if delivered != *got.rec {
			t.Errorf("answered %+v, delivered %+v", *got.rec, delivered)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the recording was not handed to the collector")
	}
}

// waitSegmenterDone waits for the stand-in segmenter to reach EOF and requires it to have
// taken every frame in order.
func (b *slowSteadySegmenter) waitSegmenterDone(t *testing.T, sent []byte) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		if _, err := os.Stat(b.done); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the segmenter did not reach EOF")
		}
		time.Sleep(5 * time.Millisecond)
	}
	got, err := os.ReadFile(b.segmented)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, sent) {
		t.Errorf("the segmenter got %d of %d bytes, or not in order", len(got), len(sent))
	}
}

// A stop order while the stream runs must not wait for a slow, steady segmenter to take the
// frames queued before it; the recording keeps every accepted frame and the segmenter gets
// them all, in order.
func TestStopOrderDoesNotWaitForSlowSegmenterWhileStreamRuns(t *testing.T) {
	t.Parallel()
	b := newSlowSteadySegmenter(t)
	sent := b.feed(t)
	b.waitSegmenterStarted(t)

	got := b.stop(t)
	b.checkRecording(t, got, sent)

	b.releaseSegmenter()
	ended := make(chan struct{})
	go func() {
		defer close(ended)
		b.srv.EndFeed("cam", 1)
	}()
	select {
	case <-ended:
	case <-time.After(10 * time.Second):
		t.Fatal("the stream did not end after the segmenter was released")
	}
	b.waitSegmenterDone(t, sent)
}

// A stop order that arrives as the stream ends must not wait for the segmenter to drain the
// frames already queued; the recording still keeps all of them and the segmenter gets them
// all, in order.
func TestStopOrderDoesNotWaitForSlowSegmenterAsStreamEnds(t *testing.T) {
	t.Parallel()
	b := newSlowSteadySegmenter(t)
	sent := b.feed(t)
	b.waitSegmenterStarted(t)

	ended := make(chan struct{})
	go func() {
		defer close(ended)
		b.srv.EndFeed("cam", 1)
	}()
	deadline := time.Now().Add(3 * time.Second)
	for b.srv.Streaming("cam", 1) {
		if time.Now().After(deadline) {
			t.Fatal("the stream did not start ending")
		}
		time.Sleep(time.Millisecond)
	}

	got := b.stop(t)
	b.checkRecording(t, got, sent)

	b.releaseSegmenter()
	select {
	case <-ended:
	case <-time.After(10 * time.Second):
		t.Fatal("the stream did not finish ending after the segmenter was released")
	}
	b.waitSegmenterDone(t, sent)
}
