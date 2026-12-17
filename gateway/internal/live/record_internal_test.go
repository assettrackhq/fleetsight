package live

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// A pull's timer ending the old pull must not stop a recording started after its check.
func TestEndPullDoesNotStopALaterRecording(t *testing.T) {
	s := New(Options{Addr: "127.0.0.1:0"})
	newRec := &recorder{arm: Arm{RequestID: "new"}, problems: &tail{}, waiting: true}
	w := &writer{
		ident: "cam", channel: 1, fps: 1, kept: &s.kept,
		problems: &tail{}, log: s.log,
	}
	s.writers[chanKey("cam", 1)] = w

	for iter := 0; iter < 2000; iter++ {
		oldRec := &recorder{arm: Arm{RequestID: "old"}, problems: &tail{}, waiting: true}
		w.mu.Lock()
		w.rec = oldRec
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
						s.writers[key] = &writer{
							ident: "cam", channel: 1, fps: 1, kept: &s.kept,
							problems: &tail{}, log: s.log,
							rec: &recorder{arm: Arm{}, problems: &tail{}, waiting: true},
						}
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
		if _, err := s.Record("cam", 1, false); err != nil {
			t.Fatalf("stop of an armed channel: %v", err)
		}
		if s.Recording("cam", 1) {
			t.Fatalf("iteration %d: the channel was still recording after the stop returned", iter)
		}
	}
}
