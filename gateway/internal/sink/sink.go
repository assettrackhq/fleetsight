// Everything the gateway learns leaves through here — one signed, batched POST to the platform.
// A batch the platform would not take goes to disk and is replayed, so an outage costs a delay, not a day.
package sink

import (
	"context"
	"encoding/json"
	"log/slog"
	"math"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

const (
	userAgent = "fleetsight-gateway/0.2"

	// How many overflow items pass between two log lines.
	spillLogEvery = 1000
	dropLogEvery  = 100

	// spillBacklog is how many overflow batches may wait for the writer before more are dropped.
	spillBacklog = 64
)

// The defaults a deployment starts from: a queue that holds a few minutes of a busy fleet, a
// batch the platform takes in one request, and a backlog probed twice a minute.
const (
	DefaultQueue       = 10000
	DefaultBatchMax    = 200
	DefaultInterval    = time.Second
	DefaultReplayEvery = 30 * time.Second
)

type Options struct {
	URL      string
	Secret   string
	Queue    int
	BatchMax int
	Interval time.Duration
	Client   *http.Client
	Now      func() time.Time
	// SpoolDir is where batches wait out an outage and where the queue overflows to. Empty,
	// or a zero cap, means neither: a batch is retried in place and the overflow is dropped.
	SpoolDir      string
	SpoolMaxBytes int64
	// ReplayEvery is how often the backlog is tried again. The platform coming back is
	// noticed within this, not on the next restart.
	ReplayEvery time.Duration
	// ReplayRetry is the first wait before a batch that just failed is tried again. It
	// doubles while the backlog stays, up to ReplayEvery, so a blip costs a second or so and
	// a real outage is probed no faster than the slow timer.
	ReplayRetry time.Duration
	// ReplayBatches caps how many spooled batches one replay pass sends, so a long backlog
	// is worked off between fresh batches and never starves them.
	ReplayBatches int
	// DrainTimeout bounds the last send on shutdown; what it cannot deliver is spooled.
	DrainTimeout time.Duration
}

type item struct {
	pos    *contract.Position
	event  *contract.Event
	media  *contract.Media
	health *contract.Health
	upload *contract.Upload
	usage  *contract.Usage
	log    *contract.LogEntry
}

type Sink struct {
	opts    Options
	in      chan item
	disk    *spool
	dropped atomic.Int64
	sent    atomic.Int64
	failed  atomic.Int64
	spooled atomic.Int64
	spilled atomic.Int64
	denied  atomic.Int64
	// stashed is set when a batch lands on disk, from a failed send or from overflow; Run
	// reads it to schedule a replay.
	stashed atomic.Bool

	// retry is Run's clock; it is exposed to tests, which read it only after Run returns.
	retry *retryClock

	// overflow holds items the queue had no room for until a batch's worth can be handed to
	// the writer, which encodes and writes it on its own goroutine: the protocol goroutines
	// pushing items never wait for the disk. A full spillCh drops, counted in dropped.
	// spillWait counts batches handed over and not yet written, for Run's shutdown.
	overMu    sync.Mutex
	overflow  []item
	spillCh   chan []item
	closed    bool // under overMu: Run has ended and the writer is gone
	spillWait sync.WaitGroup

	// Everything below belongs to the goroutine running Run: the encoder's buffer and
	// the signing hash are reused batch after batch instead of being rebuilt.
	enc *encoder
}

func New(o Options) *Sink {
	if o.Client == nil {
		// One client, so connections to the platform are kept alive between batches.
		// A followed 301, 302 or 303 turns the POST into a bodiless GET whose 200 reads as
		// delivered, and 307 or 308 carries the signature to whatever host is named.
		o.Client = &http.Client{
			Timeout:       15 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Queue <= 0 {
		o.Queue = DefaultQueue
	}
	if o.BatchMax <= 0 {
		o.BatchMax = DefaultBatchMax
	}
	if o.Interval <= 0 {
		o.Interval = DefaultInterval
	}
	if o.ReplayEvery <= 0 {
		o.ReplayEvery = DefaultReplayEvery
	}
	if o.ReplayRetry <= 0 {
		o.ReplayRetry = time.Second
	}
	if o.ReplayBatches <= 0 {
		o.ReplayBatches = 10
	}
	if o.DrainTimeout <= 0 {
		o.DrainTimeout = 10 * time.Second
	}
	s := &Sink{opts: o, in: make(chan item, o.Queue), enc: newEncoder(o.Secret)}
	// A spool that cannot be opened is said out loud and then not used: refusing to start
	// would take the cameras off the air over a directory.
	disk, err := openSpool(o.SpoolDir, o.SpoolMaxBytes, o.Now)
	if err != nil {
		slog.Error("spool", slog.Any("err", err))
	}
	s.disk = disk
	if disk != nil {
		s.spillCh = make(chan []item, spillBacklog)
		go s.writeSpills()
	}
	return s
}

func (s *Sink) Position(p contract.Position) { s.push(item{pos: &p}) }
func (s *Sink) Event(e contract.Event)       { s.push(item{event: &e}) }
func (s *Sink) Media(m contract.Media)       { s.push(item{media: &m}) }
func (s *Sink) Health(h contract.Health)     { s.push(item{health: &h}) }
func (s *Sink) Upload(u contract.Upload)     { s.push(item{upload: &u}) }
func (s *Sink) Usage(u contract.Usage)       { s.push(item{usage: &u}) }
func (s *Sink) Log(e contract.LogEntry)      { s.push(item{log: &e}) }

// push never waits for the platform or the disk: a stalled platform must not stall ingest.
// What the queue has no room for is collected, and every BatchMax items are handed to the
// writer goroutine that puts them in the spool. Without a spool, or when the writer is
// itself backed up, the item is dropped, loudly and counted on /healthz.
func (s *Sink) push(it item) {
	select {
	case s.in <- it:
	default:
		s.spill(it)
	}
}

func (s *Sink) spill(it item) {
	if s.disk == nil {
		s.drop(1)
		return
	}
	s.overMu.Lock()
	defer s.overMu.Unlock()
	if s.closed {
		s.drop(1)
		return
	}
	s.overflow = append(s.overflow, it)
	if len(s.overflow) >= s.opts.BatchMax {
		full := s.overflow
		s.overflow = nil
		s.handOver(full, false)
	}
}

// flushOverflow hands over what is left of the overflow, which has not filled a batch.
func (s *Sink) flushOverflow() {
	s.overMu.Lock()
	defer s.overMu.Unlock()
	s.flushLocked(false)
}

func (s *Sink) flushLocked(wait bool) {
	if len(s.overflow) > 0 {
		rest := s.overflow
		s.overflow = nil
		s.handOver(rest, wait)
	}
}

// closeSpills ends the writer after Run's last flush: what is left goes over without the
// drop, since nothing is pushing against a stopped Run for long, and anything pushed after
// this is dropped, never queued for a writer that has gone.
func (s *Sink) closeSpills() {
	if s.spillCh == nil {
		return
	}
	s.overMu.Lock()
	s.flushLocked(true)
	s.closed = true
	s.overMu.Unlock()
	s.spillWait.Wait()
	close(s.spillCh)
}

// handOver is called with overMu held, which is what makes the closed check and the send
// one step: no batch is sent after the channel is closed.
func (s *Sink) handOver(items []item, wait bool) {
	if s.closed {
		s.drop(int64(len(items)))
		return
	}
	s.spillWait.Add(1)
	if wait {
		s.spillCh <- items
		return
	}
	select {
	case s.spillCh <- items:
	default:
		s.spillWait.Done()
		s.drop(int64(len(items)))
	}
}

func (s *Sink) writeSpills() {
	for items := range s.spillCh {
		s.spillToDisk(items)
		s.spillWait.Done()
	}
}

// addItem files an item under the Batch field its payload belongs to.
func addItem(b *contract.Batch, it item) {
	switch {
	case it.pos != nil:
		b.Positions = append(b.Positions, *it.pos)
	case it.event != nil:
		b.Events = append(b.Events, *it.event)
	case it.media != nil:
		b.Media = append(b.Media, *it.media)
	case it.health != nil:
		b.Health = append(b.Health, *it.health)
	case it.upload != nil:
		b.Uploads = append(b.Uploads, *it.upload)
	case it.usage != nil:
		b.Usage = append(b.Usage, *it.usage)
	case it.log != nil:
		b.Log = append(b.Log, *it.log)
	}
}

// emptyItems keeps the capacity of every slice addItem fills.
func emptyItems(b *contract.Batch) {
	b.Positions = b.Positions[:0]
	b.Events = b.Events[:0]
	b.Media = b.Media[:0]
	b.Health = b.Health[:0]
	b.Uploads = b.Uploads[:0]
	b.Usage = b.Usage[:0]
	b.Log = b.Log[:0]
}

func (s *Sink) spillToDisk(items []item) {
	b := contract.Batch{Gateway: userAgent, SentAt: s.opts.Now()}
	for _, it := range items {
		addItem(&b, it)
	}
	body, err := json.Marshal(&b)
	if err == nil {
		err = s.disk.keep(body)
	}
	if err != nil {
		slog.Error("overflow could not be spooled", slog.Any("err", err))
		s.drop(int64(len(items)))
		return
	}
	s.stashed.Store(true)
	if n := s.spilled.Add(int64(len(items))); n/spillLogEvery != (n-int64(len(items)))/spillLogEvery {
		slog.Warn("sink queue full, spilling to the spool", slog.Int64("spilled", n))
	}
}

func (s *Sink) drop(n int64) {
	if total := s.dropped.Add(n); total/dropLogEvery != (total-n)/dropLogEvery || total == n {
		slog.Error("sink queue full, dropping", slog.Int64("dropped", total))
	}
}

type Stats struct {
	Queued int   `json:"queued"`
	Sent   int64 `json:"sent"`
	Failed int64 `json:"failed"`
	// Dropped is what was lost for good: a full queue with no spool, a spool the disk would
	// not write to, or a spill writer that could not keep up. Spooled is what the platform
	// would not take and waits on disk; Spilled is what the queue had no room for and went
	// there too. Dropped is our fault, the other two are the platform's or the load's.
	Dropped int64 `json:"dropped"`
	Spooled int64 `json:"spooled"`
	Spilled int64 `json:"spilled"`
	Waiting int   `json:"waiting"`
	// Denied counts every send, replays included, the platform answered 401 or 403. Most often
	// the two sides hold different secrets; a clock far off or a proxy answers the same way.
	Denied int64 `json:"denied"`
}

func (s *Sink) Stats() Stats {
	return Stats{
		Queued: len(s.in), Sent: s.sent.Load(), Failed: s.failed.Load(),
		Dropped: s.dropped.Load(), Spooled: s.spooled.Load(), Spilled: s.spilled.Load(), Waiting: s.disk.waiting(),
		Denied: s.denied.Load(),
	}
}

// replay walks the backlog, oldest first, at most ReplayBatches per call, and says whether
// more is waiting. It runs on start — a gateway that comes back up after the platform did
// must not wait for the next outage to notice — and on a timer.
func (s *Sink) replay(ctx context.Context) (more bool) {
	return s.disk.each(s.opts.ReplayBatches, func(body []byte) error {
		if err := s.send(ctx, body); err != nil {
			return err
		}
		var b contract.Batch
		if json.Unmarshal(body, &b) == nil {
			s.sent.Add(int64(countItems(&b)))
		}
		slog.Info("spooled batch delivered", slog.Int("bytes", len(body)))
		return nil
	})
}

// Run batches by size or by time, whichever comes first. When ctx is done it takes
// whatever is still queued, sends it once (spooling what the platform does not take, within
// DrainTimeout) and returns. Run returning is the signal that nothing is left in memory:
// stop every producer before cancelling ctx, because items pushed after that are lost.
func (s *Sink) Run(ctx context.Context) {
	tick := time.NewTicker(s.opts.Interval)
	defer tick.Stop()
	again := time.NewTicker(s.opts.ReplayEvery)
	defer again.Stop()
	// catchUp is true while a pass was cut short by its limit: the backlog is then worked
	// off on every tick instead of waiting for the slow replay timer.
	retry := newRetryClock(s.opts.ReplayRetry, s.opts.ReplayEvery)
	s.retry = retry
	// replayNow is every replay: one that leaves nothing waiting also resets the retry clock,
	// whichever timer started it.
	replayNow := func() bool {
		more := s.replay(ctx)
		if s.disk.waiting() == 0 {
			retry.clear()
		}
		return more
	}
	catchUp := replayNow()

	// The batch keeps its slices between flushes: a full batch is allocated once, not
	// grown from nothing every second.
	batch := contract.Batch{
		Gateway:   userAgent,
		Positions: make([]contract.Position, 0, s.opts.BatchMax),
		Events:    make([]contract.Event, 0, 32),
		Media:     make([]contract.Media, 0, 8),
		Health:    make([]contract.Health, 0, 8),
		Uploads:   make([]contract.Upload, 0, 4),
	}
	n := 0
	flush := func(c context.Context) {
		if n == 0 {
			return
		}
		batch.SentAt = s.opts.Now()
		s.post(c, &batch)
		emptyItems(&batch)
		n = 0
	}

	add := func(it item) {
		addItem(&batch, it)
		n++
	}
	// drain takes at most limit queued items, flushing whenever the batch fills, then flushes
	// the rest. Run is the only receiver, so a non-empty queue cannot block the receive.
	drain := func(c context.Context, limit int) {
		for ; limit > 0 && len(s.in) > 0; limit-- {
			add(<-s.in)
			if n >= s.opts.BatchMax {
				flush(c)
			}
		}
		flush(c)
	}

	for {
		select {
		case <-ctx.Done():
			// The context that just died would fail the request before it left the process.
			final, cancel := context.WithTimeout(context.Background(), s.opts.DrainTimeout)
			defer cancel()
			drain(final, math.MaxInt)
			s.closeSpills()
			return
		case <-tick.C:
			// select picks among ready cases at random: a dead ctx must reach the drain above.
			if ctx.Err() != nil {
				continue
			}
			// Spool order is event order: what the queue holds is older than any overflow, so
			// it is posted, and stashed if the platform is down, before overflow is handed to
			// the writer.
			drain(ctx, len(s.in))
			s.flushOverflow()
			if s.stashed.Swap(false) {
				retry.arm(s.opts.Now())
			}
			if catchUp {
				catchUp = replayNow()
			} else if retry.due(s.opts.Now()) {
				catchUp = replayNow()
				if !catchUp && s.disk.waiting() > 0 {
					retry.failed(s.opts.Now())
				}
			}
		case <-again.C:
			if ctx.Err() != nil {
				continue
			}
			catchUp = replayNow()
		case it := <-s.in:
			add(it)
			// A batch that fills as ctx dies is left to the drain: flushing it here would
			// send under the dead context and spool it unsent.
			if n >= s.opts.BatchMax && ctx.Err() == nil {
				flush(ctx)
			}
		}
	}
}
