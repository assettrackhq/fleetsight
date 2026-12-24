// What the queue holds survives shutdown or is counted as dropped.
package sink

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestShutdownWithCancelledContextStillDeliversEverything(t *testing.T) {
	for range 20 {
		platform := newDeadPlatform(t)
		platform.up.Store(true)
		s := New(Options{
			URL: platform.URL, Queue: 4, BatchMax: 2,
			Interval: time.Nanosecond, DrainTimeout: time.Second,
		})
		for range 4 {
			s.Position(samplePositions(1)[0])
		}
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		s.Run(ctx)

		got := 0
		for _, b := range platform.batches() {
			got += len(b.Positions)
		}
		if got != 4 {
			t.Fatalf("shutdown delivered %d of 4 queued items", got)
		}
	}
}

func TestSpillAfterRunIsDroppedAndCounted(t *testing.T) {
	s := New(Options{
		URL: "http://127.0.0.1:1", Queue: 1, BatchMax: 4,
		SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20,
		Interval: time.Hour, DrainTimeout: 10 * time.Millisecond,
	})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	s.Run(ctx)

	s.Position(samplePositions(1)[0])
	s.Position(samplePositions(1)[0])
	if st := s.Stats(); st.Dropped != 1 {
		t.Fatalf("an item spilled after Run stayed in the overflow uncounted: %+v", st)
	}
}

func TestARedirectIsNotDelivery(t *testing.T) {
	t.Parallel()
	var asked, followed atomic.Bool
	platform := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/moved" {
			followed.Store(true)
			return
		}
		asked.Store(true)
		http.Redirect(w, r, "/moved", http.StatusFound)
	}))
	defer platform.Close()

	s := New(Options{URL: platform.URL, DrainTimeout: time.Second})
	s.Position(samplePositions(1)[0])
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	s.Run(ctx)

	if !asked.Load() {
		t.Fatal("the batch never reached the platform")
	}
	if followed.Load() {
		t.Fatal("the redirect was followed")
	}
	if st := s.Stats(); st.Dropped != 1 {
		t.Fatalf("a redirected batch counted as delivered: %+v", st)
	}
}
