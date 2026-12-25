package live

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/contract"
	"github.com/assettrackhq/routly/gateway/internal/media"
)

// A dead preview does not end the recording the camera is still feeding.
func TestRecordingContinuesAcrossALiveSegmenterExit(t *testing.T) {
	t.Parallel()
	b := newOrderBench(t, keeps, keeps)
	b.ArmRecord("cam", 1)
	before := b.feedNumbered(60, 60)
	first := b.writers[chanKey("cam", 1)]
	if first == nil {
		t.Fatal("the live stream never started")
	}
	select {
	case <-first.seg.launched:
	case <-time.After(promptly):
		t.Fatal("the live segmenter never started")
	}
	// The process's reader reaches this callback for an unexpected ffmpeg exit. Keep
	// the fixture's cat processes, but fail just the live process's reporting path.
	first.onError(errors.New("live segmenter exited"))
	if b.Streaming("cam", 1) {
		t.Fatal("the failed live stream is still registered")
	}
	first.mu.Lock()
	if first.rec != nil {
		t.Fatal("the failed stream still owns its recorder")
	}
	first.mu.Unlock()
	b.mu.Lock()
	_, armed := b.pending[chanKey("cam", 1)]
	b.mu.Unlock()
	if !armed {
		t.Fatal("the next keyed stream did not inherit the recording request")
	}
	// First-generation processing is owned by the failed writer and may finish after
	// the next keyed frame starts its file. Drain it before stopping that successor.
	b.handsOver(before, promptly)
	// The continuation must stay an ordinary recording through the collector,
	// rather than merely leaving a zero time in the raw hand-off.
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	stored := make(pullSink, 1)
	b.opts.Recorded = Collector{Files: media.Keeper{Store: store, Sink: stored}}.Keep
	// A replacement stream carries a later camera clock; a repeated clock is ordered
	// against the old stream by the recorder on purpose.
	b.at += 2000
	after := b.feedNumbered(60, 60)
	second := b.writers[chanKey("cam", 1)]
	if second == nil || second == first {
		t.Fatal("the next key frame did not start a new stream")
	}
	if !b.Recording("cam", 1) {
		t.Fatal("the next stream did not take over the recording")
	}
	stopped, err := b.Record("cam", 1, false)
	if err != nil || stopped == nil {
		t.Fatalf("the replacement recording did not stop normally: %v", err)
	}
	select {
	case got := <-stored:
		if got.FileName != filepath.Base(stopped.Path) {
			t.Fatalf("stored %q, wanted the continued recording %q", got.FileName, stopped.Path)
		}
		bytesEqual(t, filepath.Join(store.Root, filepath.FromSlash(got.StorageKey)), after)
		if got.RequestID != "" || got.FilmedAt != nil {
			t.Fatalf("ordinary continuation gained a filming time: %+v", got)
		}
	case <-time.After(promptly):
		t.Fatal("the replacement recording was not collected")
	}
}

// A recording process dying on its own takes away no live delivery. Its status says false,
// and the ordinary start order still applies to the stream that survived it.
func TestARecorderFailureLeavesTheLiveStreamOpen(t *testing.T) {
	t.Parallel()
	b := newOrderBench(t, `head -c 1 > /dev/null; exit 1`, keeps)
	b.ArmRecord("cam", 1)
	b.feedNumbered(60, 60<<10)
	b.ends()
	if !b.Streaming("cam", 1) {
		t.Fatal("the recorder failure removed the live stream")
	}
	if _, err := b.Record("cam", 1, true); err != nil {
		t.Fatalf("the surviving live stream refused a new recording: %v", err)
	}
}

type pullSink chan contract.Media

func (p pullSink) Media(m contract.Media) { p <- m }

func waitForRecorderKey(t *testing.T, rec *recorder) {
	t.Helper()
	deadline := time.Now().Add(promptly)
	for !rec.keyed.Load() && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if !rec.keyed.Load() {
		t.Fatal("the recorder did not consume its first key frame")
	}
}

func TestAPullFailureBeforeTheRecorderStartsCompletesItsOffset(t *testing.T) {
	t.Parallel()
	b := newOrderBench(t, keeps, keeps)
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	rows := make(pullSink, 2)
	b.opts.Recorded = Collector{Files: media.Keeper{Store: store, Sink: rows}}.Keep
	filmed := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	key := chanKey("cam", 1)
	b.ArmPull("cam", 1, Arm{RequestID: "pull", FootageAt: filmed})
	b.at = 50_000
	b.feed(1, true)
	first := b.writers[key]
	first.mu.Lock()
	rec := first.rec
	first.mu.Unlock()
	if rec == nil || rec.keyed.Load() {
		t.Fatal("one frame unexpectedly published a recording origin")
	}
	// Before the first rate is sampled, beginning arms without launching a process.
	held, release := make(chan struct{}), make(chan struct{})
	var releaseOnce sync.Once
	unblock := func() { releaseOnce.Do(func() { close(release) }) }
	// Also stop an unfinished successor before newOrderBench waits in its cleanup.
	defer func() { unblock(); b.EndFeed("cam", 1) }()
	rec.beforeFirstKey = func() { close(held); <-release }
	b.writerFailed(key, "cam", first, errors.New("live failed before the first key published"))
	go first.keep(rec, 25)
	go first.segment(25, false) // Drain the old segmenter's queued input off the real pipe.
	select {
	case <-held:
	case <-time.After(promptly):
		t.Fatal("the recorder did not consume the queued key frame")
	}
	if rec.keyed.Load() {
		t.Fatal("the test consumed the key before the live failure")
	}
	b.at = 52_000
	b.feed(30, true)
	second := b.writers[key]
	unblock()
	select {
	case <-rec.finished:
	case <-time.After(promptly):
		t.Fatal("the released key frame did not finish the first recording")
	}
	if got := rec.first.Load(); got != 50_000 {
		t.Fatalf("the queued key frame published origin %d, want 50000", got)
	}

	waitForRecorderKey(t, second.rec)
	second.mu.Lock()
	carried := second.rec.arm
	origin := second.rec.origin.Load()
	second.mu.Unlock()
	if carried.previous != rec || origin != 50_000 {
		t.Fatalf("the continuation carried %+v with origin %d, want the queued frame at 50000", carried, origin)
	}
	b.EndFeed("cam", 1)
	for i, want := range []time.Time{filmed, filmed.Add(2 * time.Second)} {
		select {
		case recording := <-rows:
			if !recording.StartedAt.Equal(filmed) || recording.FilmedAt == nil || !recording.FilmedAt.Equal(want) {
				t.Fatalf("part %d has origin %s and start %v, want origin %s and start %s", i+1, recording.StartedAt, recording.FilmedAt, filmed, want)
			}
		case <-time.After(promptly):
			t.Fatalf("part %d was not collected", i+1)
		}
	}
}

func TestAnEmptyMiddleContinuationKeepsTheFirstOrigin(t *testing.T) {
	t.Parallel()
	b := newOrderBench(t, keeps, keeps)
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	rows := make(pullSink, 2)
	b.opts.Recorded = Collector{Files: media.Keeper{Store: store, Sink: rows}}.Keep
	filmed := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	key := chanKey("cam", 1)
	b.ArmPull("cam", 1, Arm{RequestID: "pull", FootageAt: filmed})

	// The first writer establishes an absolute camera-clock origin deliberately
	// unlike the zero-valued sentinel that used to stand for no recording.
	const origin = uint64(1_700_000_000_000)
	b.at = origin
	b.feed(1, true)
	first := b.writers[key]
	go first.keep(first.rec, 25)
	go first.segment(25, false)
	waitForRecorderKey(t, first.rec)
	first.onError(errors.New("first live segmenter exited"))

	// One frame arms the intermediate recorder without sampling a rate. Its key
	// never publishes, but the already-continued arm still owns the first origin.
	b.at += 3980
	b.feed(1, true)
	second := b.writers[key]
	middle := second.rec
	if _, ok := middle.next(); !ok {
		t.Fatal("the intermediate recording did not hold its key frame")
	}
	second.onError(errors.New("second live segmenter exited before its first key"))
	go second.keep(middle, 25)
	go second.segment(25, false)

	b.at += 3980
	thirdAt := b.at
	b.feed(1, true)
	third := b.writers[key]
	b.feed(29, true)
	waitForRecorderKey(t, third.rec)
	third.mu.Lock()
	carried := third.rec.arm
	actualOrigin := third.rec.origin.Load()
	third.mu.Unlock()
	if !carried.continued || carried.first != origin || carried.previous != middle {
		t.Fatalf("the third recording lost the continued arm: %+v", carried)
	}
	if middle.keyed.Load() {
		t.Fatal("the supposedly empty middle recording published a key")
	}
	if actualOrigin != origin {
		t.Fatalf("the third recording reset its origin to %d, want %d", actualOrigin, origin)
	}
	b.EndFeed("cam", 1)

	for i, want := range []time.Time{filmed, filmed.Add(time.Duration(thirdAt-origin) * time.Millisecond)} {
		select {
		case recording := <-rows:
			if !recording.StartedAt.Equal(filmed) || recording.FilmedAt == nil || !recording.FilmedAt.Equal(want) {
				t.Fatalf("published part %d has request origin %s and footage start %v, want origin %s and start %s", i+1, recording.StartedAt, recording.FilmedAt, filmed, want)
			}
		case <-time.After(promptly):
			t.Fatalf("published part %d was not collected", i+1)
		}
	}
}

func TestAPullFailureBeforeTheRecorderStartsKeepsItsOrigin(t *testing.T) {
	t.Parallel()
	b := newOrderBench(t, keeps, keeps)
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	rows := make(pullSink, 2)
	b.opts.Recorded = Collector{Files: media.Keeper{Store: store, Sink: rows}}.Keep
	filmed := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	b.ArmPull("cam", 1, Arm{RequestID: "pull", FootageAt: filmed})

	b.at = 50_000
	b.feed(1, true)
	first := b.writers[chanKey("cam", 1)]
	first.mu.Lock()
	rec, fps := first.rec, first.fps
	first.mu.Unlock()
	if rec == nil || fps != 0 || rec.keyed.Load() {
		t.Fatalf("one frame unexpectedly published a recording origin: rec=%p fps=%d", rec, fps)
	}
	// With no sampled rate, neither sink goroutine has launched. Discard the queued
	// frame so the live failure leaves no recorded camera origin at all.
	if _, ok := rec.next(); !ok {
		t.Fatal("the first recording did not hold its key frame")
	}
	first.onError(errors.New("live failed before recorder start"))
	go first.keep(rec, 15)
	go first.segment(15, false) // Keep the old playlist away from the replacement's directory.

	b.at += 2000
	b.feed(30, true)
	b.EndFeed("cam", 1)
	select {
	case recording := <-rows:
		if !recording.StartedAt.Equal(filmed) || recording.FilmedAt == nil || !recording.FilmedAt.Equal(filmed) {
			t.Fatalf("the first recorded part has request origin %s and footage start %v, want the inherited %s", recording.StartedAt, recording.FilmedAt, filmed)
		}
	case <-time.After(promptly):
		t.Fatal("the part after an empty recording was not collected")
	}
}

func TestASplitPullKeepsBothParts(t *testing.T) {
	t.Parallel()
	b := newOrderBench(t, keeps, keeps)
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	rows := make(pullSink, 3)
	b.opts.Recorded = Collector{Files: media.Keeper{Store: store, Sink: rows}}.Keep
	filmed := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	b.ArmPull("cam", 1, Arm{RequestID: "pull", FootageAt: filmed})
	b.feed(30, true)
	first := b.writers[chanKey("cam", 1)]
	select {
	case <-first.seg.launched:
	case <-time.After(promptly):
		t.Fatal("the live segmenter never started")
	}

	// Fail the live process between two keyed streams of the same armed pull,
	// rather than ending the pull through its timer. This case asserts a split
	// offset, so the recorder must have consumed its origin first.
	waitForRecorderKey(t, first.rec)
	first.onError(errors.New("live segmenter exited"))
	var firstPart contract.Media
	select {
	case firstPart = <-rows:
	case <-time.After(promptly):
		t.Fatal("the first pull part was not stored")
	}

	b.at += 2000
	secondAt := b.at
	b.feed(30, true)
	second := b.writers[chanKey("cam", 1)]
	if second == nil || second == first {
		t.Fatal("the next key frame did not start a new stream")
	}

	// A repeated live failure counts from the same origin, not from the part
	// whose camera timestamp happened to precede it.
	waitForRecorderKey(t, second.rec)
	select {
	case <-second.seg.launched:
	case <-time.After(promptly):
		t.Fatal("the second live segmenter never started")
	}
	second.onError(errors.New("second live segmenter exited"))
	var secondPart contract.Media
	select {
	case secondPart = <-rows:
	case <-time.After(promptly):
		t.Fatal("the second pull part was not stored")
	}
	b.at += 2000
	thirdAt := b.at
	b.feed(30, true)
	third := b.writers[chanKey("cam", 1)]
	if third == nil || third == second {
		t.Fatal("the third live failure did not start another stream")
	}
	b.EndFeed("cam", 1)
	var thirdPart contract.Media
	select {
	case thirdPart = <-rows:
	case <-time.After(promptly):
		t.Fatal("the third pull part was not stored")
	}
	parts := []struct {
		part contract.Media
		want time.Time
	}{
		{firstPart, filmed},
		{secondPart, filmed.Add(time.Duration(secondAt) * time.Millisecond)},
		{thirdPart, filmed.Add(time.Duration(thirdAt) * time.Millisecond)},
	}
	for i, a := range parts {
		if a.part.RequestID != "pull" {
			t.Fatalf("part %d lost its pull: %q", i+1, a.part.RequestID)
		}
		if a.part.SizeBytes == 0 {
			t.Fatalf("part %d is empty: %+v", i+1, a.part)
		}
		if !a.part.StartedAt.Equal(filmed) || a.part.FilmedAt == nil || !a.part.FilmedAt.Equal(a.want) {
			t.Fatalf("part %d has origin %s and start %v, want origin %s and start %s", i+1, a.part.StartedAt, a.part.FilmedAt, filmed, a.want)
		}
		for j, b := range parts[:i] {
			if a.part.Key == b.part.Key {
				t.Fatalf("parts %d and %d share storage key %q", j+1, i+1, a.part.Key)
			}
		}
	}
}

func bytesEqual(t *testing.T, file string, slices ...[]byte) {
	t.Helper()
	got, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	want := bytes.Join(slices, nil)
	if !bytes.Equal(got, want) {
		t.Fatalf("record %s: %d of %d bytes survived", file, commonPrefix(got, want), len(want))
	}
}

func commonPrefix(a, b []byte) int {
	i := 0
	for i < len(a) && i < len(b) && a[i] == b[i] {
		i++
	}
	return i
}

func TestRecordingOrdersBeforeAndAfterLiveFailure(t *testing.T) {
	t.Run("stop before the failure is not undone", func(t *testing.T) {
		b := newOrderBench(t, keeps, keeps)
		b.ArmRecord("cam", 1)
		b.feedNumbered(60, 60)
		first := b.writers[chanKey("cam", 1)]
		b.answers(delivered)
		first.onError(errors.New("live segmenter exited"))
		if b.Recording("cam", 1) {
			t.Fatal("the live failure revived a recording the person stopped")
		}
	})

	t.Run("stop after the failure cancels the continuation", func(t *testing.T) {
		b := newOrderBench(t, keeps, keeps)
		b.ArmRecord("cam", 1)
		b.feedNumbered(60, 60)
		b.writers[chanKey("cam", 1)].onError(errors.New("live segmenter exited"))
		if !b.Recording("cam", 1) {
			t.Fatal("the live failure did not preserve the recording request")
		}
		b.answers(delivered)
		if b.Recording("cam", 1) {
			t.Fatal("the inherited recording stayed armed after it was stopped")
		}
	})

	t.Run("start cannot attach a recorder to a failed writer", func(t *testing.T) {
		s, w, _ := orderWriter(t)
		key := chanKey("cam", 1)
		s.mu.Lock()
		s.writers[key] = w
		w.mu.Lock()
		w.liveFailed = true
		w.mu.Unlock()
		s.mu.Unlock()
		if _, err := s.Record("cam", 1, true); err != nil {
			t.Fatalf("the order could not wait for the replacement stream: %v", err)
		}
		if !s.Recording("cam", 1) {
			t.Fatal("the next stream was not armed for recording")
		}
		w.mu.Lock()
		orphaned := w.rec
		w.mu.Unlock()
		if orphaned != nil {
			t.Fatal("the failed writer owns a recorder with no next frame source")
		}
	})
}

type orderAnswer struct {
	rec *Recording
	err error
}

func TestRecordOrderOwnsTheWriterDecisionAcrossLiveFailure(t *testing.T) {
	for _, on := range []bool{true, false} {
		name := "start is not lost"
		if !on {
			name = "stop cannot be rearmed"
		}
		t.Run(name, func(t *testing.T) {
			b := newOrderBench(t, keeps, keeps)
			if !on {
				b.ArmRecord("cam", 1)
			}
			b.feed(30, true)
			first := b.writers[chanKey("cam", 1)]
			entered, answered, unblock := pauseOrderBeforeWriterDecision(t, b, on)
			<-entered
			failure := startLiveFailure(first)
			unblock()
			answer := receive(t, answered)
			<-failure
			b.beforeRecordOrder = nil
			if answer.err != nil || !on && answer.rec == nil {
				t.Fatalf("the ordered recording decision failed: %+v", answer)
			}
			if on && !b.Recording("cam", 1) {
				t.Fatal("the failed live stream did not inherit the ordered start")
			}
			if !on && b.Recording("cam", 1) {
				t.Fatal("the live failure rearmed the ordered stop")
			}
			b.feed(30, true)
			if on {
				b.answers(delivered)
			} else if b.Recording("cam", 1) {
				t.Fatal("the keyed replacement stream restarted the stopped recording")
			}
		})
	}
}

func pauseOrderBeforeWriterDecision(t *testing.T, b *orderBench, on bool) (<-chan struct{}, <-chan orderAnswer, func()) {
	t.Helper()
	entered, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	unblock := func() { once.Do(func() { close(release) }) }
	t.Cleanup(unblock)
	b.beforeRecordOrder = func() {
		close(entered)
		<-release
	}
	answered := make(chan orderAnswer, 1)
	go func() {
		rec, err := b.Record("cam", 1, on)
		answered <- orderAnswer{rec: rec, err: err}
	}()
	return entered, answered, unblock
}

func startLiveFailure(w *writer) <-chan struct{} {
	done := make(chan struct{})
	go func() {
		w.onError(errors.New("live segmenter exited"))
		close(done)
	}()
	return done
}

func receive(t *testing.T, answered <-chan orderAnswer) orderAnswer {
	t.Helper()
	select {
	case answer := <-answered:
		return answer
	case <-time.After(promptly):
		t.Fatal("the record order did not answer")
		return orderAnswer{}
	}
}
