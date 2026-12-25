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

// waiting is how many frames are still in a sink's queue.
func waiting(k *sink) int {
	k.mu.Lock()
	defer k.mu.Unlock()
	return len(k.queue)
}

// gatedWriter is an orderWriter whose ffmpegs read nothing until open is called, with frames
// larger than a pipe queued for the segmenter.
func gatedWriter(t *testing.T) (w *writer, dir string, open func()) {
	t.Helper()
	gate, open := newGate(t)
	_, w, dir = orderWriter(t)
	stub, err := os.ReadFile(w.ffmpeg)
	if err != nil {
		t.Fatal(err)
	}
	wait := "#!/bin/sh\nwhile [ ! -f \"" + gate + "\" ]; do sleep 0.01; done\n"
	w.ffmpeg = filepath.Join(t.TempDir(), "ffmpeg")
	execstub.Write(t, w.ffmpeg, strings.Replace(string(stub), "#!/bin/sh\n", wait, 1))
	// Registered after orderWriter's cleanup, so it runs before the writer is stopped.
	t.Cleanup(open)
	warmWriter(t, w)
	return w, dir, open
}

// padded is a frame a pipe holds only a few of.
func padded(text string) []byte { return append([]byte(text), make([]byte, 30<<10)...) }

// Frames accepted before record was pressed stay out of the recording, even when they are
// still queued when the order comes.
func TestFramesAcceptedBeforeStartRecordingAreNotRecorded(t *testing.T) {
	t.Parallel()
	w, dir, open := gatedWriter(t)
	recordDir := filepath.Join(dir, "recordings")

	for i := range 5 {
		if err := w.write(padded("before-start"), i == 0, uint64(3000+i*10)); err != nil {
			t.Fatal(err)
		}
	}
	if waiting(w.seg) == 0 {
		t.Fatal("no frame accepted before the order was still queued")
	}
	if err := w.startRecording(recordDir, "cam", 1, Arm{}); err != nil {
		t.Fatal(err)
	}

	if err := w.write([]byte("after-start"), true, 3080); err != nil {
		t.Fatal(err)
	}
	if err := w.write([]byte("after-start-2"), false, 3120); err != nil {
		t.Fatal(err)
	}
	open()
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
	if !strings.Contains(string(fed), "after-start") || !strings.Contains(string(fed), "after-start-2") {
		t.Fatalf("the recording is missing frames accepted after record was pressed: %q", fed)
	}
}

// Frames accepted before the stop request was made all reach the recording before its
// pipe closes, also the ones still queued when the order comes.
func TestFramesAcceptedBeforeStopRecordingAreRecorded(t *testing.T) {
	t.Parallel()
	w, dir, open := gatedWriter(t)
	recordDir := filepath.Join(dir, "recordings")
	if err := w.startRecording(recordDir, "cam", 1, Arm{}); err != nil {
		t.Fatal(err)
	}

	const tails = 9
	if err := w.write(padded("kept-0"), true, 3000); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= tails; i++ {
		if err := w.write(padded("KEPT-TAIL"), false, uint64(3000+i*40)); err != nil {
			t.Fatal(err)
		}
	}
	w.mu.Lock()
	rec := w.rec
	w.mu.Unlock()
	if waiting(rec.sink) == 0 {
		t.Fatal("no frame accepted before the order was still queued")
	}
	stopErr := make(chan error, 1)
	go func() {
		_, err := w.stopRecording()
		stopErr <- err
	}()
	for deadline := time.Now().Add(3 * time.Second); ; time.Sleep(time.Millisecond) {
		w.mu.Lock()
		taken := w.rec == nil
		w.mu.Unlock()
		if taken {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the order did not take the recording off the stream")
		}
	}
	if err := w.write([]byte("after-stop"), true, 4000); err != nil {
		t.Fatal(err)
	}
	open()
	if err := <-stopErr; err != nil {
		t.Fatal(err)
	}
	fed, err := os.ReadFile(filepath.Join(recordDir, "fed.h264"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(fed), "kept-0") {
		t.Fatal("the stop lost the first frame accepted before it")
	}
	if n := strings.Count(string(fed), "KEPT-TAIL"); n != tails {
		t.Fatalf("the stop kept %d of %d tail frames accepted before it", n, tails)
	}
	if strings.Contains(string(fed), "after-stop") {
		t.Fatal("the recording kept a frame accepted after the stop")
	}
}
