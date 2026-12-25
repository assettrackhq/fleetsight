package live

import (
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
)

// A sink that never drains must not hold stop for feedWait: stop closes the pipe after
// stopDrain, without waiting for mu behind the pump's blocked write.
func TestStopInterruptsAStalledSinkWithoutWaitingForFeedWait(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	marker := filepath.Join(dir, "marker")
	drained := filepath.Join(dir, "drained")
	ffmpeg := filepath.Join(dir, "ffmpeg")
	script := "#!/bin/sh\n" +
		"while [ ! -f \"" + marker + "\" ]; do sleep 0.01; done\n" +
		"cat > /dev/null\n" +
		"touch \"" + drained + "\"\n"
	execstub.Write(t, ffmpeg, script)
	s := New(Options{
		Dir: dir, FFmpeg: ffmpeg, Linger: time.Millisecond,
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	w := s.start(new(int), "cam", 1, stream.CodecH264)
	warmWriter(t, w)

	payload := make([]byte, 60<<10)
	for i := 0; i < 200; i++ {
		if err := w.write(payload, false, uint64(3000+i*40)); err != nil {
			t.Fatal(err)
		}
	}
	// Once the queue is at its bound the sink has stopped taking frames and the pump is
	// blocked in a pipe write whose deadline is feedWait away.
	deadline := time.Now().Add(3 * time.Second)
	for {
		w.seg.mu.Lock()
		queued := len(w.seg.queue)
		w.seg.mu.Unlock()
		if queued >= queueBound {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the writer queue never filled: %d frames", queued)
		}
		time.Sleep(5 * time.Millisecond)
	}

	started := time.Now()
	w.stop()
	took := time.Since(started)
	if took > 2*time.Second {
		t.Fatalf("stop took %s with a stalled sink, want well under feedWait (%s)", took, feedWait)
	}

	// Let the stub drain only now: it sees EOF on its input only if stop closed the pipe
	// while the sink was still blocked.
	if err := os.WriteFile(marker, []byte("go"), 0o644); err != nil {
		t.Fatal(err)
	}
	for deadline = time.Now().Add(3 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if _, err := os.Stat(drained); err == nil {
			break
		}
	}
	if _, err := os.Stat(drained); err != nil {
		t.Fatalf("the pipe was not closed while the sink was stalled: %v", err)
	}
	done := make(chan struct{})
	go func() { s.kept.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("the segmenter was not reaped after its pipe closed")
	}
	waitRemoved(t, filepath.Join(dir, "cam", "1"))
}
