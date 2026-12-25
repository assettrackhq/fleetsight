package live

import (
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// standInRecorder is a recording whose ffmpeg never started and whose queue is already done.
func standInRecorder(arm Arm) *recorder {
	rec := &recorder{sink: newSink(slog.Default()), arm: arm, problems: &tail{}, waiting: true, finished: make(chan struct{})}
	close(rec.done)
	return rec
}

// A pull's timer ending the old pull must not stop a recording started after its check.
func TestEndPullDoesNotStopALaterRecording(t *testing.T) {
	t.Parallel()
	s := New(Options{Addr: "127.0.0.1:0"})
	newRec := standInRecorder(Arm{RequestID: "new"})
	w := &writer{
		ident: "cam", channel: 1, fps: 1, kept: &s.kept,
		problems: &tail{}, log: s.log,
	}
	key := chanKey("cam", 1)
	s.writers[key], s.latest[key] = w, w

	for iter := 0; iter < 2000; iter++ {
		oldRec := standInRecorder(Arm{RequestID: "old"})
		w.mu.Lock()
		w.rec = oldRec
		w.latest.Store(oldRec)
		w.mu.Unlock()
		var swapped atomic.Bool
		stop := make(chan struct{})
		var wg sync.WaitGroup
		for range 4 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for {
					select {
					case <-stop:
						return
					default:
					}
					if w.mu.TryLock() {
						if w.rec == oldRec {
							w.rec = newRec
							w.latest.Store(newRec)
							swapped.Store(true)
						}
						w.mu.Unlock()
					}
				}
			}()
		}
		s.EndPull("cam", 1, "old")
		close(stop)
		wg.Wait()
		if swapped.Load() {
			w.mu.Lock()
			got := w.rec
			w.mu.Unlock()
			if got != newRec {
				t.Fatalf("iteration %d: EndPull of an older pull stopped the newer recording", iter)
			}
		}
	}
}

// Stopping an armed channel as its stream opens stops the recording rather than racing past it.
func TestStoppingAnArmedChannelAsItsStreamOpensStillStopsIt(t *testing.T) {
	t.Parallel()
	s := New(Options{Dir: t.TempDir(), FFmpeg: "true", Linger: time.Millisecond})
	key := chanKey("cam", 1)
	stop := make(chan struct{})
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				if s.mu.TryLock() {
					if _, ok := s.pending[key]; ok {
						delete(s.pending, key)
						rec := standInRecorder(Arm{})
						w := &writer{
							ident: "cam", channel: 1, fps: 1, kept: &s.kept,
							problems: &tail{}, log: s.log, rec: rec,
						}
						w.latest.Store(rec)
						s.writers[key], s.latest[key] = w, w
					}
					s.mu.Unlock()
				}
			}
		}()
	}
	defer func() {
		close(stop)
		wg.Wait()
	}()

	for iter := 0; iter < 500; iter++ {
		s.mu.Lock()
		s.pending[key] = Arm{}
		delete(s.writers, key)
		s.mu.Unlock()
		// The stand-in recording has no ffmpeg, so a stop that reached it answers a failure.
		if _, err := s.Record("cam", 1, false); errors.Is(err, ErrNothingToRecord) {
			t.Fatalf("stop of an armed channel: %v", err)
		}
		if s.Recording("cam", 1) {
			t.Fatalf("iteration %d: the channel was still recording after the stop returned", iter)
		}
	}
}

func TestAnOpeningStreamCanBeDisarmedBeforeItsRecorderIsBegun(t *testing.T) {
	t.Parallel()
	s := New(Options{})
	key := chanKey("cam", 1)
	old := standInRecorder(Arm{})
	old.answered.Store(true)
	opening := &writer{kept: &s.kept}
	opening.latest.Store(old)
	s.writers[key], s.latest[key], s.pending[key] = opening, opening, Arm{}

	recording, err := s.Record("cam", 1, false)
	if recording != nil || err != nil {
		t.Fatalf("an unstarted recording borrowed an old writer's outcome: %+v, %v", recording, err)
	}
	if s.Recording("cam", 1) {
		t.Fatal("the opening stream's arm survived its stop")
	}
	if !s.Streaming("cam", 1) {
		t.Fatal("a recording stop removed the still-opening stream")
	}
}

func TestAFeedRecordingCarriesTheUTCMark(t *testing.T) {
	t.Parallel()
	s := New(Options{Dir: t.TempDir(), FFmpeg: orderFFmpeg(t), Linger: time.Millisecond})
	w := s.start(feedWriter, "cam", 1, 1)
	if !w.utc {
		t.Fatal("a writer fed by a listener was not marked UTC")
	}
	if err := w.startRecording(filepath.Join(t.TempDir(), "rec"), "cam", 1, Arm{}); err != nil {
		t.Fatal(err)
	}
	if w.rec == nil || !w.rec.utc {
		t.Fatal("the recorder did not keep the UTC mark")
	}
	if err := w.write([]byte("frame"), true, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		w.stop()
		// shutdown closes the segmenter's pipe and reaps it on its own goroutine, counting
		// it on s.kept; wait for that so no ffmpeg is still writing into w.dir when
		// t.TempDir removes the tree.
		s.kept.Wait()
		// That goroutine then removes w.dir after w.linger; wait for it so t.TempDir's
		// RemoveAll does not run alongside the writer's own removal.
		waitRemoved(t, w.dir)
	})
	got, err := w.stopRecording()
	if err != nil {
		t.Fatal(err)
	}
	if !got.UTC {
		t.Fatalf("finished recording lost the UTC mark: %+v", got)
	}
	plain := s.start(new(int), "cam", 2, 1)
	if plain.utc {
		t.Fatal("a JT/T 1078 stream was marked UTC")
	}
}

// waitRemoved waits for a writer's goroutine to remove its directory after its linger, so
// t.TempDir's cleanup never removes the same tree from under that removal.
func waitRemoved(t *testing.T, path string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("the writer's goroutine still had %s after its linger", path)
}
