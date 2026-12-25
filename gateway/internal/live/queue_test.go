package live

import (
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"
)

func fullQueueWriter() *writer {
	w := &writer{log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	w.cond = sync.NewCond(&w.qmu)
	for i := 0; i < queueBound; i++ {
		w.queue = append(w.queue, queued{frame: &pendingFrame{heldFrame: heldFrame{data: []byte("queued"), key: true, at: uint64(i)}}})
	}
	w.frames = queueBound
	return w
}

func queuedText(w *writer, from int) []string {
	var out []string
	for _, item := range w.queue[from:] {
		out = append(out, string(item.frame.data))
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
	if _, ok := w.next(); !ok {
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
	if _, ok := w.next(); !ok {
		t.Fatal("the full queue had no frame to take")
	}
	if err := w.write([]byte("inside-gap"), false, 4040); err != nil {
		t.Fatal(err)
	}
	if err := w.write([]byte("resume-key"), true, 4080); err != nil {
		t.Fatal(err)
	}
	if _, ok := w.next(); !ok {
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
