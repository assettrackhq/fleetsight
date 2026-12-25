package live

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
)

// orderFFmpeg writes a stub that keeps everything fed to it next to the file it was
// asked to produce, so a test can read exactly which frames reached the segmenter or
// the recording.
func orderFFmpeg(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "ffmpeg")
	script := "#!/bin/sh\n" +
		"for a in \"$@\"; do last=\"$a\"; done\n" +
		"cat > \"$(dirname \"$last\")/fed.h264\"\n" +
		"echo fed > \"$last\"\n"
	execstub.Write(t, path, script)
	return path
}

func orderWriter(t *testing.T) (*Server, *writer, string) {
	t.Helper()
	dir := t.TempDir()
	s := New(Options{Dir: dir, FFmpeg: orderFFmpeg(t), Linger: time.Millisecond})
	w := s.start(new(int), "cam", 1, stream.CodecH264)
	t.Cleanup(func() {
		w.stop()
		done := make(chan struct{})
		go func() { s.kept.Wait(); close(done) }()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
		}
		// The writer's goroutine removes its directory after the linger, once s.kept has
		// let Close return; wait for that before t.TempDir removes the tree.
		waitRemoved(t, filepath.Join(dir, "cam", "1"))
	})
	return s, w, dir
}

// warmWriter feeds the writer's first second so it knows the frame rate and starts its
// segmenter; the recording boundary is then measured after that.
func warmWriter(t *testing.T, w *writer) {
	t.Helper()
	for i := 0; i < rateMostHeld; i++ {
		if err := w.write([]byte("warm"), i == 0, uint64(1000+i*40)); err != nil {
			t.Fatal(err)
		}
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		w.mu.Lock()
		fps := w.fps
		w.mu.Unlock()
		if fps > 0 {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("the writer never learned its frame rate")
}

// controlQueued reports whether a recording control is waiting in the pump queue. The
// caller holds w.mu, so the pump is parked in deliver and the queue cannot drain past it.
func controlQueued(w *writer) bool {
	w.qmu.Lock()
	defer w.qmu.Unlock()
	for _, item := range w.queue {
		if item.ctl != nil {
			return true
		}
	}
	return false
}

// waitControlQueued waits until the control call in flight has been appended behind the
// frames already written. The pump is held at w.mu while this runs.
func waitControlQueued(w *writer) bool {
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if controlQueued(w) {
			return true
		}
		time.Sleep(5 * time.Millisecond)
	}
	return false
}

// Frames accepted before record was pressed stay out of the recording, even when they are
// still queued when the control is appended.
func TestFramesAcceptedBeforeStartRecordingAreNotRecorded(t *testing.T) {
	t.Parallel()
	_, w, dir := orderWriter(t)
	warmWriter(t, w)
	recordDir := filepath.Join(dir, "recordings")

	// Hold mu so the pump cannot deliver the pre-start frames before startRecording is
	// queued behind them, which is the ordering that decides the boundary.
	w.mu.Lock()
	if err := w.write([]byte("before-start"), true, 3000); err != nil {
		w.mu.Unlock()
		t.Fatal(err)
	}
	if err := w.write([]byte("before-start-2"), false, 3040); err != nil {
		w.mu.Unlock()
		t.Fatal(err)
	}
	startErr := make(chan error, 1)
	go func() { startErr <- w.startRecording(recordDir, "cam", 1, Arm{}) }()
	queued := waitControlQueued(w)
	w.mu.Unlock()
	if !queued {
		t.Fatal("startRecording was never queued behind the frames already accepted")
	}
	if err := <-startErr; err != nil {
		t.Fatal(err)
	}

	if err := w.write([]byte("after-start"), true, 3080); err != nil {
		t.Fatal(err)
	}
	if err := w.write([]byte("after-start-2"), false, 3120); err != nil {
		t.Fatal(err)
	}
	if _, err := w.stopRecording(); err != nil {
		t.Fatal(err)
	}
	fed, err := os.ReadFile(filepath.Join(recordDir, "fed.h264"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(fed), "before-start") {
		t.Fatalf("the recording kept frames accepted before record was pressed: %q", fed)
	}
	if !strings.Contains(string(fed), "after-start") {
		t.Fatalf("the recording is missing frames accepted after record was pressed: %q", fed)
	}
}

// Frames accepted before the stop request was made all reach the recording before its
// pipe closes, whether the pump or the order itself hands them over.
func TestFramesAcceptedBeforeStopRecordingAreRecorded(t *testing.T) {
	t.Parallel()
	_, w, dir := orderWriter(t)
	warmWriter(t, w)
	recordDir := filepath.Join(dir, "recordings")
	if err := w.startRecording(recordDir, "cam", 1, Arm{}); err != nil {
		t.Fatal(err)
	}

	const tails = 9
	w.mu.Lock()
	if err := w.write([]byte("kept-0"), true, 3000); err != nil {
		w.mu.Unlock()
		t.Fatal(err)
	}
	for i := 1; i <= tails; i++ {
		if err := w.write([]byte("KEPT-TAIL"), false, uint64(3000+i*40)); err != nil {
			w.mu.Unlock()
			t.Fatal(err)
		}
	}
	stopErr := make(chan error, 1)
	go func() {
		_, err := w.stopRecording()
		stopErr <- err
	}()
	w.mu.Unlock()
	if err := <-stopErr; err != nil {
		t.Fatal(err)
	}
	fed, err := os.ReadFile(filepath.Join(recordDir, "fed.h264"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(fed), "kept-0") {
		t.Fatalf("the stop lost the first frame accepted before it: %q", fed)
	}
	if n := strings.Count(string(fed), "KEPT-TAIL"); n != tails {
		t.Fatalf("the stop kept %d of %d tail frames accepted before it: %q", n, tails, fed)
	}
}
