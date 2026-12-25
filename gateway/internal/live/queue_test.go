package live

import (
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func fullQueueWriter() *writer {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	w := &writer{log: log, fps: 25, seg: newSink(log)}
	for i := 0; i < queueBound; i++ {
		w.seg.queue = append(w.seg.queue, heldFrame{data: []byte("queued"), key: true, at: uint64(i)})
	}
	return w
}

func queuedText(w *writer, from int) []string {
	var out []string
	for _, item := range w.seg.queue[from:] {
		out = append(out, string(item.data))
	}
	return out
}

// Room made by a healthy pump is used rather than dropping the frame immediately.
func TestAFullQueueWaitsForPumpProgress(t *testing.T) {
	t.Parallel()
	w := fullQueueWriter()
	done := make(chan error, 1)
	go func() { done <- w.write([]byte("kept"), false, 4000) }()

	time.Sleep(20 * time.Millisecond)
	if _, ok := w.seg.next(); !ok {
		t.Fatal("the full queue had no frame to take")
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("a write did not wake when the pump made room")
	}
	if got := queuedText(w, queueBound-1); len(got) != 1 || got[0] != "kept" {
		t.Fatalf("the frame was not queued behind the remaining frames: %q", got)
	}
}

// Once a frame is dropped, accepting another non-key frame would leave the sink decoding
// a reference to a picture it never received.
func TestAFullQueueResumesAtAKeyFrameAfterDropping(t *testing.T) {
	t.Parallel()
	w := fullQueueWriter()
	if err := w.write([]byte("first-drop"), false, 4000); err != nil {
		t.Fatal(err)
	}
	if _, ok := w.seg.next(); !ok {
		t.Fatal("the full queue had no frame to take")
	}
	if err := w.write([]byte("inside-gap"), false, 4040); err != nil {
		t.Fatal(err)
	}
	if err := w.write([]byte("resume-key"), true, 4080); err != nil {
		t.Fatal(err)
	}
	if _, ok := w.seg.next(); !ok {
		t.Fatal("the queue had no frame to take after the key frame")
	}
	if err := w.write([]byte("after-key"), false, 4120); err != nil {
		t.Fatal(err)
	}

	got := strings.Join(queuedText(w, queueBound-2), ",")
	if got != "resume-key,after-key" {
		t.Fatalf("the queue after the gap is %q, want only the key frame and its successors", got)
	}
}

// Two full queues hold the reader for one queueWait, not one each, and a queue that has room
// takes the frame whatever the other one does.
func TestFullQueuesShareOneWait(t *testing.T) {
	t.Parallel()
	w := fullQueueWriter()
	stalled := fullQueueWriter().seg
	w.rec = &recorder{sink: stalled}
	started := time.Now()
	if err := w.write([]byte("lost"), true, 4000); err != nil {
		t.Fatal(err)
	}
	if took := time.Since(started); took > queueWait+500*time.Millisecond {
		t.Fatalf("the reader was held for %s, want at most %s", took, queueWait)
	}

	if _, ok := w.seg.next(); !ok {
		t.Fatal("the full queue had no frame to take")
	}
	if err := w.write([]byte("kept"), true, 4040); err != nil {
		t.Fatal(err)
	}
	if got := queuedText(w, queueBound-1); len(got) != 1 || got[0] != "kept" {
		t.Fatalf("the sink with room holds %q behind the queue, want the frame", got)
	}
	if got := waiting(stalled); got != queueBound {
		t.Fatalf("the stalled sink holds %d frames, want %d", got, queueBound)
	}
}
