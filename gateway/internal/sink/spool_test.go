// An outage must cost a delay, not a morning: what the platform refused has to be on disk and come back.
// And the disk must have a floor — a gateway that fills its own filesystem takes the cameras with it.
package sink

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/contract"
)

// deadPlatform refuses everything until it is switched on, which is what a backend being
// redeployed looks like from here.
type deadPlatform struct {
	*httptest.Server
	up   atomic.Bool
	hits atomic.Int64
	mu   sync.Mutex
	took []contract.Batch
}

func newDeadPlatform(t *testing.T) *deadPlatform {
	t.Helper()
	p := &deadPlatform{}
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.hits.Add(1)
		if !p.up.Load() {
			http.Error(w, "down", http.StatusBadGateway)
			return
		}
		var b contract.Batch
		if err := json.NewDecoder(r.Body).Decode(&b); err != nil {
			t.Errorf("decode: %v", err)
		}
		p.mu.Lock()
		p.took = append(p.took, b)
		p.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(p.Close)
	return p
}

func (p *deadPlatform) batches() []contract.Batch {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]contract.Batch(nil), p.took...)
}

func TestARefusedBatchWaitsOnDiskAndComesBack(t *testing.T) {
	platform := newDeadPlatform(t)
	dir := t.TempDir()
	s := New(Options{URL: platform.URL, Secret: "shh", SpoolDir: dir, SpoolMaxBytes: 1 << 20})

	// The platform is down. One attempt, then the batch has to be somewhere.
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	batch := contract.Batch{Gateway: "test", Positions: samplePositions(3)}
	s.post(ctx, &batch)
	cancel()

	if st := s.Stats(); st.Waiting != 1 || st.Spooled != 3 || st.Sent != 0 {
		t.Fatalf("a refused batch did not reach the disk: %+v", st)
	}
	if left, _ := os.ReadDir(dir); len(left) != 1 {
		t.Fatalf("want one file waiting, got %d", len(left))
	}

	// The platform comes back, and nobody has to send anything again by hand.
	platform.up.Store(true)
	s.replay(context.Background())

	got := platform.batches()
	if len(got) != 1 || len(got[0].Positions) != 3 {
		t.Fatalf("the backlog did not arrive whole: %+v", got)
	}
	if st := s.Stats(); st.Waiting != 0 || st.Sent != 3 {
		t.Fatalf("a delivered batch is still on disk, or was not counted as sent: %+v", st)
	}
}

func TestTheBacklogGoesOutOldestFirst(t *testing.T) {
	platform := newDeadPlatform(t)
	s := New(Options{URL: platform.URL, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20})

	for _, ident := range []string{"first", "second", "third"} {
		ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
		p := samplePositions(1)
		p[0].Ident = ident
		s.post(ctx, &contract.Batch{Gateway: "test", Positions: p})
		cancel()
	}

	platform.up.Store(true)
	s.replay(context.Background())

	got := platform.batches()
	if len(got) != 3 {
		t.Fatalf("want three batches replayed, got %d", len(got))
	}
	for i, want := range []string{"first", "second", "third"} {
		if got[i].Positions[0].Ident != want {
			t.Fatalf("batch %d is %q, want %q — the backlog is out of order",
				i, got[i].Positions[0].Ident, want)
		}
	}
}

func TestAStillDeadPlatformKeepsTheRest(t *testing.T) {
	t.Parallel()
	platform := newDeadPlatform(t)
	s := New(Options{URL: platform.URL, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20})
	for range 3 {
		ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
		s.post(ctx, &contract.Batch{Gateway: "test", Positions: samplePositions(1)})
		cancel()
	}

	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	s.replay(ctx)
	cancel()

	if st := s.Stats(); st.Waiting != 3 {
		t.Fatalf("a failed replay must leave the backlog alone: %+v", st)
	}
}

func TestTheSpoolHasACeiling(t *testing.T) {
	dir := t.TempDir()
	// Room for roughly one of these batches, so the second one pushes the first out.
	sp, err := openSpool(dir, 200, time.Now)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	for _, body := range [][]byte{make([]byte, 150), make([]byte, 150)} {
		if err := sp.keep(body); err != nil {
			t.Fatalf("keep: %v", err)
		}
	}
	if got := sp.waiting(); got != 1 {
		t.Fatalf("want the oldest dropped and one left, got %d", got)
	}
}

func TestWhileABacklogWaitsANewBatchGoesStraightToDisk(t *testing.T) {
	var hits atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		http.Error(w, "down", http.StatusBadGateway)
	}))
	defer srv.Close()
	s := New(Options{URL: srv.URL, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20})

	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	s.post(ctx, &contract.Batch{Gateway: "test", Positions: samplePositions(1)})
	cancel()
	before := hits.Load()

	start := time.Now()
	s.post(context.Background(), &contract.Batch{Gateway: "test", Positions: samplePositions(2)})
	if took := time.Since(start); took > 200*time.Millisecond {
		t.Fatalf("a batch behind a backlog was retried for %v", took)
	}
	if hits.Load() != before {
		t.Fatalf("the platform was tried again with a backlog waiting")
	}
	if st := s.Stats(); st.Waiting != 2 || st.Spooled != 3 {
		t.Fatalf("the second batch is not on disk: %+v", st)
	}
}

func TestReplayWorksOffALongBacklogInSlices(t *testing.T) {
	t.Parallel()
	platform := newDeadPlatform(t)
	s := New(Options{URL: platform.URL, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20, ReplayBatches: 2})
	for _, ident := range []string{"a", "b", "c", "d", "e"} {
		p := samplePositions(1)
		p[0].Ident = ident
		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		s.post(ctx, &contract.Batch{Gateway: "test", Positions: p})
		cancel()
	}
	platform.up.Store(true)

	if more := s.replay(context.Background()); !more {
		t.Fatal("a pass cut short by its limit must say more is waiting")
	}
	if st := s.Stats(); st.Waiting != 3 || len(platform.batches()) != 2 {
		t.Fatalf("one pass should send two batches: %+v", st)
	}
	for s.replay(context.Background()) {
	}
	got := platform.batches()
	for i, want := range []string{"a", "b", "c", "d", "e"} {
		if len(got) != 5 || got[i].Positions[0].Ident != want {
			t.Fatalf("the slices lost the order: %d batches", len(got))
		}
	}
}

func TestShutdownDeliversWhatIsStillQueued(t *testing.T) {
	t.Parallel()
	for range 20 {
		platform := newDeadPlatform(t)
		platform.up.Store(true)
		s := New(Options{URL: platform.URL, BatchMax: 2})
		for range 5 {
			s.Position(samplePositions(1)[0])
		}
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		s.Run(ctx)

		n := 0
		for _, b := range platform.batches() {
			n += len(b.Positions)
		}
		if n != 5 {
			t.Fatalf("shutdown delivered %d of 5 queued items", n)
		}
	}
}

func TestShutdownSpoolsWhatThePlatformWillNotTake(t *testing.T) {
	platform := newDeadPlatform(t)
	s := New(Options{URL: platform.URL, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20, DrainTimeout: 100 * time.Millisecond})
	for range 5 {
		s.Position(samplePositions(1)[0])
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	s.Run(ctx)

	if st := s.Stats(); st.Queued != 0 || st.Spooled != 5 {
		t.Fatalf("queued items were lost at shutdown: %+v", st)
	}
}

func TestAPoisonBatchDoesNotBlockTheBacklog(t *testing.T) {
	var mu sync.Mutex
	var got []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b contract.Batch
		_ = json.NewDecoder(r.Body).Decode(&b)
		if b.Positions[0].Ident == "poison" {
			http.Error(w, "bad", http.StatusBadRequest)
			return
		}
		mu.Lock()
		got = append(got, b.Positions[0].Ident)
		mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	dir := t.TempDir()
	s := New(Options{URL: srv.URL, SpoolDir: dir, SpoolMaxBytes: 1 << 20})
	for _, ident := range []string{"poison", "good"} {
		p := samplePositions(1)
		p[0].Ident = ident
		body, _ := json.Marshal(contract.Batch{Gateway: "test", Positions: p})
		if err := s.disk.keep(body); err != nil {
			t.Fatal(err)
		}
	}

	s.replay(context.Background())

	if len(got) != 1 || got[0] != "good" {
		t.Fatalf("the batch behind the poison one did not arrive: %v", got)
	}
	if st := s.Stats(); st.Waiting != 0 {
		t.Fatalf("the poison batch still blocks replay: %+v", st)
	}
	if aside, _ := filepath.Glob(filepath.Join(dir, "*.rejected")); len(aside) != 1 {
		t.Fatalf("want the refused batch set aside, got %v", aside)
	}
}

func TestStatsAnswerWhileABacklogIsBeingSent(t *testing.T) {
	sp, err := openSpool(t.TempDir(), 1<<20, time.Now)
	if err != nil {
		t.Fatal(err)
	}
	_ = sp.keep([]byte("{}"))
	release := make(chan struct{})
	started := make(chan struct{})
	go sp.each(0, func([]byte) error {
		close(started)
		<-release
		return nil
	})
	<-started
	answered := make(chan int, 1)
	go func() { answered <- sp.waiting() }()
	select {
	case <-answered:
	case <-time.After(time.Second):
		t.Fatal("waiting() is stuck behind a send in progress")
	}
	close(release)
}

func TestTheNewestBatchSurvivesTheCap(t *testing.T) {
	sp, err := openSpool(t.TempDir(), 100, time.Now)
	if err != nil {
		t.Fatal(err)
	}
	_ = sp.keep(make([]byte, 50))
	if err := sp.keep(make([]byte, 300)); err != nil {
		t.Fatal(err)
	}
	if got := sp.waiting(); got != 1 {
		t.Fatalf("a batch over the cap must stay, alone: %d waiting", got)
	}
}

func TestSetAsideBatchesCountTowardTheCapAndGoFirst(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	sp, err := openSpool(dir, 200, time.Now)
	if err != nil {
		t.Fatal(err)
	}
	_ = sp.keep(make([]byte, 100))
	_ = sp.reject(make([]byte, 100))
	_ = sp.keep(make([]byte, 100))
	if got := sp.waiting(); got != 2 {
		t.Fatalf("live batches: %d, want 2", got)
	}
	if aside, _ := filepath.Glob(filepath.Join(dir, "*.rejected")); len(aside) != 0 {
		t.Fatalf("the set-aside batch should have been dropped first: %v", aside)
	}
}

func TestOpeningTheSpoolClearsHalfWrittenFiles(t *testing.T) {
	dir := t.TempDir()
	orphan := filepath.Join(dir, "00000000000000000001-000001"+ext+".tmp")
	if err := os.WriteFile(orphan, []byte("{"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := openSpool(dir, 1<<20, time.Now); err != nil {
		t.Fatal(err)
	}
	if left, _ := os.ReadDir(dir); len(left) != 0 {
		var names []string
		for _, e := range left {
			names = append(names, e.Name())
		}
		t.Fatalf("a crash leftover survived: %s", strings.Join(names, ","))
	}
}

// slowDeadPlatform answers 502 after a delay, the way a platform behind a struggling proxy does.
func slowDeadPlatform(t *testing.T, delay time.Duration, hits *atomic.Int64) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		time.Sleep(delay)
		http.Error(w, "down", http.StatusBadGateway)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestAFailingBatchIsSpooledAfterOneAttempt(t *testing.T) {
	defer func(was time.Duration) { firstBackoff = was }(firstBackoff)
	firstBackoff = 50 * time.Millisecond
	const delay = 100 * time.Millisecond
	var hits atomic.Int64
	srv := slowDeadPlatform(t, delay, &hits)
	s := New(Options{URL: srv.URL, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20})

	start := time.Now()
	s.post(context.Background(), &contract.Batch{Gateway: "test", Positions: samplePositions(1)})
	took := time.Since(start)

	t.Logf("post blocked the loop for %v", took)
	if took > 4*delay {
		t.Fatalf("post held the loop for %v, want one attempt (about %v)", took, delay)
	}
	if st := s.Stats(); st.Waiting != 1 || st.Failed != 1 || hits.Load() != 1 {
		t.Fatalf("the failed batch is not on disk after one attempt: %+v, %d requests", st, hits.Load())
	}
}

// The loop also writes the spool, so it is as slow as the disk: the test counts requests and batches,
// and gives up only once none has reached the disk for a while. The queue holds every item, so none
// can spill.
func TestRunKeepsDrainingWhilePlatformFails(t *testing.T) {
	t.Parallel()
	const items = 20
	var hits atomic.Int64
	srv := slowDeadPlatform(t, 100*time.Millisecond, &hits)
	s := New(Options{
		URL: srv.URL, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 24,
		Queue: items, BatchMax: 1, Interval: 10 * time.Millisecond,
		ReplayEvery: time.Hour, ReplayRetry: time.Hour,
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx); close(done) }()

	for range items {
		s.Position(samplePositions(1)[0])
	}
	for landed, since := s.Stats().Waiting, time.Now(); landed < items && time.Since(since) < 5*time.Second; {
		time.Sleep(5 * time.Millisecond)
		if now := s.Stats().Waiting; now != landed {
			landed, since = now, time.Now()
		}
	}
	st, asked := s.Stats(), hits.Load()
	cancel()
	<-done

	if st.Waiting != items || st.Dropped != 0 || asked != 1 {
		t.Fatalf("want %d batches on disk after one request, got %d requests: %+v", items, asked, st)
	}
}

func TestOverflowSpillsToTheSpoolInsteadOfBeingLost(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	// Nothing runs the loop, so the queue stays full after its two slots.
	s := New(Options{Queue: 2, BatchMax: 4, SpoolDir: dir, SpoolMaxBytes: 1 << 20})
	for range 13 {
		s.Position(samplePositions(1)[0])
	}
	s.flushOverflow()
	s.spillWait.Wait()

	st := s.Stats()
	if st.Dropped != 0 || st.Spilled != 11 || st.Waiting != 3 {
		t.Fatalf("want 11 items spilled over 3 files and none dropped: %+v", st)
	}
	var total int
	s.disk.each(0, func(body []byte) error {
		var b contract.Batch
		if err := json.Unmarshal(body, &b); err != nil {
			t.Fatal(err)
		}
		total += countItems(&b)
		return nil
	})
	if total != 11 {
		t.Fatalf("spilled files hold %d items, want 11", total)
	}
}

// The protocol goroutines push items; a slow or stuck disk must cost them nothing.
func TestPushDoesNotWaitForTheDisk(t *testing.T) {
	t.Parallel()
	s := New(Options{Queue: 1, BatchMax: 2, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20})
	s.disk.mu.Lock() // the writer is stuck in keep
	released := false
	release := func() {
		if !released {
			released = true
			s.disk.mu.Unlock()
		}
	}
	defer release()

	start := time.Now()
	for range 1 + 2*(spillBacklog+4) {
		s.Position(samplePositions(1)[0])
	}
	took := time.Since(start)
	st := s.Stats()
	t.Logf("%d pushes took %v with the disk held", 1+2*(spillBacklog+4), took)
	if took > 100*time.Millisecond {
		t.Fatalf("push waited for the disk: %v", took)
	}
	if st.Waiting != 0 || st.Dropped == 0 {
		t.Fatalf("a writer that cannot keep up must drop and count, not queue without bound: %+v", st)
	}

	release()
	s.flushOverflow()
	s.spillWait.Wait()
	pushed := int64(1 + 2*(spillBacklog+4))
	// One item sits in the queue; every other one is on disk or counted as dropped.
	if st := s.Stats(); st.Spilled == 0 || st.Spilled+st.Dropped != pushed-1 {
		t.Fatalf("%d pushed, 1 queued, but spilled %d + dropped %d", pushed, st.Spilled, st.Dropped)
	}
}

func TestSpoolCountersFollowTheFiles(t *testing.T) {
	t.Parallel()
	sp, err := openSpool(t.TempDir(), 1<<20, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{"a", "bb", "ccc"} {
		if err := sp.keep([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	_ = sp.reject([]byte("dddd"))
	check := func(when string) {
		t.Helper()
		size, count := sp.size.Load(), sp.count.Load()
		sp.mu.Lock()
		sp.recount()
		sp.mu.Unlock()
		if size != sp.size.Load() || count != sp.count.Load() {
			t.Fatalf("%s: counters %d bytes, %d batches; disk says %d, %d", when, size, count, sp.size.Load(), sp.count.Load())
		}
	}
	check("after writes")
	n := 0
	sp.each(0, func([]byte) error {
		n++
		if n == 2 {
			return &rejectedError{status: "400"}
		}
		return nil
	})
	check("after a delivery and a refusal")
	if sp.waiting() != 0 {
		t.Fatalf("waiting %d", sp.waiting())
	}

	dir := t.TempDir()
	first, _ := openSpool(dir, 1<<20, nil)
	_ = first.keep([]byte("one"))
	_ = first.keep([]byte("three"))
	_ = first.reject([]byte("ignored"))
	again, err := openSpool(dir, 1<<20, nil)
	if err != nil {
		t.Fatal(err)
	}
	if again.waiting() != 2 || again.size.Load() != first.size.Load() {
		t.Fatalf("a reopened spool counts %d batches, %d bytes; want %d, %d",
			again.waiting(), again.size.Load(), first.waiting(), first.size.Load())
	}

	small, _ := openSpool(t.TempDir(), 10, nil)
	for range 5 {
		_ = small.keep([]byte("123456"))
	}
	if small.waiting() != 1 || small.size.Load() > 12 {
		t.Fatalf("the cap left %d batches, %d bytes", small.waiting(), small.size.Load())
	}
}

func TestTheRetryWaitDoublesUpToTheCapAndResets(t *testing.T) {
	r := newRetryClock(time.Second, 30*time.Second)
	// A fixed fake time keeps these scheduling checks independent of wall time.
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	r.arm(now)
	first := r.at
	if at := first.Sub(now); at < 500*time.Millisecond || at >= 1500*time.Millisecond {
		t.Fatalf("first retry in %v, want [500ms, 1.5s)", at)
	}
	r.arm(now.Add(time.Second))
	if !r.at.Equal(first) {
		t.Fatalf("arming an already scheduled retry moved it from %v to %v", first, r.at)
	}
	if r.due(first.Add(-time.Nanosecond)) || !r.due(first) || !r.due(first.Add(time.Nanosecond)) {
		t.Fatalf("due at %v: before, at and after the schedule %v", now, first)
	}

	want := []time.Duration{2, 4, 8, 16, 30}
	for i, w := range want {
		r.failed(now)
		if r.wait != w*time.Second {
			t.Fatalf("failure %d wait = %v, want %v", i+1, r.wait, w*time.Second)
		}
		checkRetrySchedule(t, i+1, r, r.at.Sub(now))
	}
	// At the cap every failure keeps the wait at 30 s and schedules within the
	// capped spread [15 s, 30 s], never past the max.
	for i := range 32 {
		later := now.Add(time.Duration(i+1) * time.Minute)
		r.failed(later)
		if r.wait != 30*time.Second {
			t.Fatalf("capped failure %d wait = %v, want 30s", i+1, r.wait)
		}
		if at := r.at.Sub(later); at < 15*time.Second || at > 30*time.Second {
			t.Fatalf("capped failure %d schedules retry in %v from the failure time, want [15s, 30s]", i+1, at)
		}
	}
	later := now.Add(time.Hour)
	r.clear()
	if r.wait != time.Second || !r.at.IsZero() || r.due(later) {
		t.Fatalf("a cleared backlog left the clock at %v / %v", r.wait, r.at)
	}
}

func checkRetrySchedule(t *testing.T, failure int, r *retryClock, at time.Duration) {
	t.Helper()
	upper := min(3*r.wait/2, r.max)
	if at < r.wait/2 || at > upper || (at == upper && upper < r.max) {
		t.Fatalf("failure %d schedules retry in %v, want within [%v, %v]", failure, at, r.wait/2, upper)
	}
}

func TestJitteredSpreadsWithinItsRange(t *testing.T) {
	d := time.Second
	below, above := false, false
	for range 256 {
		got := jittered(d)
		if got < d/2 || got >= 3*d/2 {
			t.Fatalf("jittered(%v) = %v, want [%v, %v)", d, got, d/2, 3*d/2)
		}
		below = below || got < d
		above = above || got >= d
	}
	if !below || !above {
		t.Fatalf("jittered(%v) did not vary across its range", d)
	}
}

// After an outage that stretched the wait and a backlog that emptied by itself, the clock
// is back on the short wait: the next failure is retried soon, not after the stretched one.
func TestTheRetryClockIsResetOnceTheBacklogClears(t *testing.T) {
	t.Parallel()
	platform := newDeadPlatform(t)
	s := New(Options{
		URL: platform.URL, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20, BatchMax: 1,
		Interval: 5 * time.Millisecond, ReplayEvery: time.Hour, ReplayRetry: 20 * time.Millisecond,
		ReplayBatches: 2,
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx); close(done) }()

	until := func(what string, ok func() bool) {
		t.Helper()
		for deadline := time.Now().Add(5 * time.Second); !ok(); time.Sleep(2 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatalf("%s: %+v", what, s.Stats())
			}
		}
	}
	s.Position(samplePositions(1)[0])
	until("the batch never reached the disk", func() bool { return s.Stats().Waiting == 1 })
	until("failed replays never reached the platform", func() bool { return platform.hits.Load() >= 4 })

	platform.up.Store(true)
	until("the backlog never cleared", func() bool { return s.Stats().Waiting == 0 })
	cancel()
	<-done
	if s.retry.wait != 20*time.Millisecond || !s.retry.at.IsZero() {
		t.Fatalf("a cleared backlog left the clock at %v / %v", s.retry.wait, s.retry.at)
	}
}

func TestOverflowWithoutASpoolIsStillCounted(t *testing.T) {
	s := New(Options{Queue: 1})
	for range 5 {
		s.Position(samplePositions(1)[0])
	}
	if st := s.Stats(); st.Dropped != 4 || st.Spilled != 0 {
		t.Fatalf("%+v", st)
	}
}

func TestAFailedBatchIsRetriedSoonNotOnTheSlowTimer(t *testing.T) {
	t.Parallel()
	platform := newDeadPlatform(t)
	s := New(Options{
		URL: platform.URL, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20,
		Interval: 10 * time.Millisecond, ReplayEvery: time.Hour, ReplayRetry: 50 * time.Millisecond,
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()

	s.Position(samplePositions(1)[0])
	deadline := time.Now().Add(2 * time.Second)
	for s.Stats().Waiting == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if s.Stats().Waiting != 1 {
		t.Fatalf("the failed batch never reached the disk: %+v", s.Stats())
	}

	platform.up.Store(true)
	for s.Stats().Waiting != 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if st := s.Stats(); st.Waiting != 0 || st.Sent != 1 {
		t.Fatalf("one failure left the batch waiting for the slow replay timer: %+v", st)
	}
}

// Run's end stops the spill writer, and what was waiting for it is on disk by then.
func TestRunEndsTheSpillWriterAndKeepsWhatWasHandedOver(t *testing.T) {
	t.Parallel()
	s := New(Options{Queue: 1, BatchMax: 2, SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20, Interval: time.Hour})
	for range 6 {
		s.Position(samplePositions(1)[0])
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	s.Run(ctx)

	if _, open := <-s.spillCh; open {
		t.Fatal("the spill channel is still open after Run returned")
	}
	if st := s.Stats(); st.Spilled != 5 || st.Dropped != 0 {
		t.Fatalf("what the queue could not hold must be on disk: %+v", st)
	}
}

func TestSpoolOrderFollowsEventOrderWhenTheQueueOverflowsDuringAnOutage(t *testing.T) {
	t.Parallel()
	platform := newDeadPlatform(t)
	dir := t.TempDir()
	s := New(Options{
		URL: platform.URL, SpoolDir: dir, SpoolMaxBytes: 1 << 20,
		Queue: 3, BatchMax: 100, Interval: 20 * time.Millisecond, DrainTimeout: time.Second,
	})
	// Six reports with room for three: the first three wait in the queue, the rest overflow.
	for i := range 6 {
		p := samplePositions(1)[0]
		p.Ident = string(rune('a' + i))
		s.Position(p)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx); close(done) }()
	deadline := time.Now().Add(3 * time.Second)
	for s.Stats().Spooled+s.Stats().Spilled < 6 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	<-done

	var got []string
	for _, name := range s.disk.files() {
		body, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		var b contract.Batch
		if err := json.Unmarshal(body, &b); err != nil {
			t.Fatal(err)
		}
		for _, p := range b.Positions {
			got = append(got, p.Ident)
		}
	}
	if strings.Join(got, "") != "abcdef" {
		t.Fatalf("spooled order %v, want a..f", got)
	}
}

func TestWithoutASpoolAStashedBatchAndAnEncodeFailureAreCountedAsDropped(t *testing.T) {
	t.Parallel()
	platform := newDeadPlatform(t)
	s := New(Options{URL: platform.URL})
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	s.post(ctx, &contract.Batch{Gateway: "test", Positions: samplePositions(4)})
	if st := s.Stats(); st.Dropped != 4 {
		t.Fatalf("a batch lost with no spool was not counted: %+v", st)
	}

	// NaN cannot be encoded as JSON.
	bad := samplePositions(2)
	bad[0].Lat = math.NaN()
	s.post(context.Background(), &contract.Batch{Gateway: "test", Positions: bad})
	if st := s.Stats(); st.Dropped != 6 {
		t.Fatalf("a batch that would not encode was not counted: %+v", st)
	}
}

// A log entry is queued, spilled and replayed like the other kinds, or a device's history has holes.
func TestALogEntryTravelsLikeEveryOtherKind(t *testing.T) {
	t.Parallel()
	p := newDeadPlatform(t)
	p.up.Store(true)
	s := New(Options{URL: p.URL, Queue: 1, BatchMax: 1, Interval: 10 * time.Millisecond,
		SpoolDir: t.TempDir(), SpoolMaxBytes: 1 << 20})
	for _, event := range []string{"session.opened", "session.closed"} {
		s.Log(contract.LogEntry{Ident: "1001", At: time.Now(), Event: event})
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx); close(done) }()
	deadline := time.Now().Add(3 * time.Second)
	var got []string
	for len(got) < 2 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
		got = got[:0]
		for _, b := range p.batches() {
			for _, e := range b.Log {
				got = append(got, e.Event)
			}
		}
	}
	cancel()
	<-done
	if len(got) != 2 || s.Stats().Spilled != 1 {
		t.Fatalf("log entries delivered %v, stats %+v; want both, one through the spool", got, s.Stats())
	}
}
