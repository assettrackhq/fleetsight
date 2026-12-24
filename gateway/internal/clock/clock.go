// Knows the zone each camera's clock runs in, so every time it sends becomes UTC and every time
// sent to it is in its own clock. A JT/T 808 time carries no zone and the standard fixes it at
// GMT+8, but a camera runs on whatever its installer set. A zone a camera declares is kept;
// until a recorder declares one, live readings may teach it an offset.
package clock

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	// ZoneStep is the spacing of every zone in use, a whole number of quarter hours from UTC.
	// Zones therefore differ by at least this, so a clock reading closer to UTC than this is
	// a fast clock rather than a zone.
	ZoneStep = 15 * time.Minute
	// A live report reaches the gateway within seconds. A reading further than this from a
	// quarter hour is a clock that has drifted or a report that waited, and says nothing.
	Slack = 2 * time.Minute
	// UTC-12 to UTC+14 are the zones that exist.
	minOffset = -12 * time.Hour
	maxOffset = 14 * time.Hour
	// Readings in a row that must agree before a learned offset is taken or changed.
	agree = 3
	// Contradicting receipt bursts in a row that are logged once per episode.
	contradictBursts = agree
	// An upload can lag its newest report by minutes or more, which makes a right-zone clock
	// look behind by that lag. In practice upload lag stays within minutes to about two hours;
	// an apparent skew within this bound cannot be told from lag, so it is never logged, while
	// a larger one is logged as an observation once per episode. A right-zone upload delayed
	// beyond the bound is indistinguishable from a behind clock: the bound is a calibration,
	// not a correctness guarantee. Stored times are never touched either way.
	minContradiction = 2 * time.Hour
	// A live clock advances its wall clock and receipt together; allow several seconds of
	// mobile bunching (latency varying 0 to 5 s), with Slack bounding the rest.
	liveJitter = 5 * time.Second
	// Receipt that must pass since the last counted reading before another can count. A
	// burst draining a buffer advances P.T much faster, and learning then takes a minute.
	liveSpan = 30 * time.Second
	// How far ahead of the count's anchor a report may run before it is a backlog. Small steps
	// of a burst add up to this; live pairs and bunching stay inside it.
	backlogLead = 30 * time.Second
	// How many distinct P.T wall clocks one recorder remembers the time it gave them when that
	// time came from the receipt. A position is resent a few times with ordinary reports in
	// between, so one slot does not hold; oldest is dropped first to keep the memory bounded.
	repeatMemory = 8
)

// Book holds one clock state per camera: the zone it declared and the offset proven from live
// readings. A nil Book knows nothing, and every camera is in the default. Only a declared zone
// is saved to disk: a guess is not a fact a restart should keep.
type Book struct {
	path     string
	mu       sync.Mutex
	recs     map[string]*recorder
	fallback *time.Location
}

// liveGate keeps the last counted reading as the anchor. A same-candidate reading counts only
// once at least liveSpan of receipt has passed since the anchor and its wall clock advanced by
// the same amount within liveJitter; before that it neither counts nor moves the anchor. After
// liveSpan a positive advance outside the jitter starts the count again from this message, while
// a repeated P.T with no advance never counts. Resolve also compares each report with the
// count's anchor: a wall clock running more than backlogLead ahead of receipt restarts the count
// as a backlog, and an unusable report newer than the anchor clears it. A backlog drained at
// its recorded pace, an upload whose only usable report is delayed, or a short quarter-hour-delayed
// burst advance P.T and receipt together and cannot be told from a live clock change.
type liveGate struct {
	wall, recv time.Time
}

type gateVerdict int

const (
	gateIgnore gateVerdict = iota
	gateCount
	gateRestart
)

func (g *liveGate) check(wall, received time.Time) gateVerdict {
	recvAdv := received.Sub(g.recv)
	if recvAdv < liveSpan {
		return gateIgnore
	}
	wallAdv := wall.Sub(g.wall)
	if wallAdv <= 0 {
		return gateIgnore
	}
	g.wall, g.recv = wall, received
	if diff := wallAdv - recvAdv; diff >= -liveJitter && diff <= liveJitter {
		return gateCount
	}
	return gateRestart
}

// burstWatch notices a declared but unproven recorder whose clock keeps contradicting its
// declaration in receipt bursts, as a recorder sending grouped uploads does. A burst is every
// report less than liveSpan of receipt after its head; its head is the newest wall, so a whole
// upload is judged by the report nearest its receipt. A new burst finalizes the old head, and
// contradictBursts contradicting heads in a row warn once per episode. It never moves an offset
// or changes a stored time; it only makes a clock no live gate will prove visible in the log.
type burstWatch struct {
	has        bool
	headWall   time.Time
	headRecv   time.Time
	reading    time.Duration
	readingOK  bool
	contradict time.Duration
	count      int
	warned     bool
}

// report adds one live report to the burst window and returns the finalized head's reading when
// a new burst completes an unwarned contradicting episode.
func (w *burstWatch) report(wall, received time.Time, reading time.Duration, readingOK bool, declared time.Duration) (time.Duration, bool) {
	if !w.has || received.Sub(w.headRecv) >= liveSpan {
		var alert time.Duration
		var alerting bool
		if w.has {
			alert, alerting = w.finalize(declared)
		}
		w.has = true
		w.headWall, w.headRecv, w.reading, w.readingOK = wall, received, reading, readingOK
		return alert, alerting
	}
	if wall.After(w.headWall) {
		w.headWall, w.headRecv, w.reading, w.readingOK = wall, received, reading, readingOK
	}
	return 0, false
}

func (w *burstWatch) finalize(declared time.Duration) (time.Duration, bool) {
	if !w.readingOK {
		w.count = 0
		return 0, false
	}
	if w.reading == declared {
		w.count, w.contradict, w.warned = 0, 0, false
		return 0, false
	}
	if skew := w.reading - declared; skew <= minContradiction && skew >= -minContradiction {
		w.count = 0
		return 0, false
	}
	if w.count == 0 || w.reading != w.contradict {
		w.contradict, w.count = w.reading, 1
	} else {
		w.count++
	}
	if w.count >= contradictBursts && !w.warned {
		w.warned = true
		return w.reading, true
	}
	return 0, false
}

type recorder struct {
	declared    time.Duration
	hasDeclared bool
	proven      time.Duration
	hasProven   bool
	candidate   time.Duration
	seen        int
	gate        liveGate
	repeats     []keptTime
	watch       burstWatch
}

// keptTime is the time one P.T got when it was derived from the receipt, not the clock.
type keptTime struct {
	wall time.Time
	at   time.Time
}

func (r *recorder) kept(wall time.Time) (time.Time, bool) {
	for _, k := range r.repeats {
		if k.wall.Equal(wall) {
			return k.at, true
		}
	}
	return time.Time{}, false
}

func (r *recorder) keep(wall, at time.Time) {
	if len(r.repeats) >= repeatMemory {
		copy(r.repeats, r.repeats[1:])
		r.repeats = r.repeats[:len(r.repeats)-1]
	}
	r.repeats = append(r.repeats, keptTime{wall: wall, at: at})
}

func (r *recorder) known() (time.Duration, bool) {
	if r.hasProven {
		return r.proven, true
	}
	if r.hasDeclared {
		return r.declared, true
	}
	return 0, false
}

// entry is one camera in the file, seconds east of UTC. Older gateways read only declared and
// ignore proven; any other key or a bare number is ignored.
type entry struct {
	Declared *int `json:"declared,omitempty"`
	Proven   *int `json:"proven,omitempty"`
}

// Open reads the zones kept at path, so a restart does not send every camera back to the
// default until it declares again. An empty path keeps nothing on disk.
func Open(path string) (*Book, error) {
	b := &Book{path: path, recs: map[string]*recorder{}}
	if path == "" {
		return b, nil
	}
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return b, nil
	}
	if err != nil {
		return nil, err
	}
	var saved map[string]json.RawMessage
	if err := json.Unmarshal(data, &saved); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	for ident, raw := range saved {
		var e entry
		if json.Unmarshal(raw, &e) != nil {
			continue
		}
		r := &recorder{}
		if e.Declared != nil {
			if d := time.Duration(*e.Declared) * time.Second; valid(d) {
				r.declared, r.hasDeclared = d, true
			}
		}
		if e.Proven != nil {
			if p := time.Duration(*e.Proven) * time.Second; valid(p) {
				r.proven, r.hasProven = p, true
			}
		}
		if r.hasDeclared || r.hasProven {
			b.recs[ident] = r
		}
	}
	return b, nil
}

// SetFallback is the zone used when nothing is known about a recorder yet. Nil means UTC.
func (b *Book) SetFallback(loc *time.Location) {
	if b != nil {
		b.mu.Lock()
		b.fallback = loc
		b.mu.Unlock()
	}
}

// Loc is the zone ident's clock runs in, or def until the camera has declared one.
func (b *Book) Loc(ident string, def *time.Location) *time.Location {
	if offset, ok := b.Offset(ident); ok {
		return zone(offset)
	}
	return def
}

// Offset is the proven offset if there is one, otherwise the declared zone. False until either.
func (b *Book) Offset(ident string) (time.Duration, bool) {
	if b == nil {
		return 0, false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if r := b.recs[ident]; r != nil {
		return r.known()
	}
	return 0, false
}

// WithinSlack reports whether at is close enough to around to be a live message.
func WithinSlack(at, around time.Time) bool {
	d := at.Sub(around)
	return d >= -Slack && d <= Slack
}

// Declared is the zone the camera stated, and false when it has stated none.
func (b *Book) Declared(ident string) (time.Duration, bool) {
	if b == nil {
		return 0, false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if r := b.recs[ident]; r != nil && r.hasDeclared {
		return r.declared, true
	}
	return 0, false
}

// Reading is the quarter-hour offset one live report suggests, or false when the report waited
// or the clock was never set.
func Reading(wall, received time.Time) (time.Duration, bool) {
	if wall.IsZero() || received.IsZero() {
		return 0, false
	}
	raw := wall.Sub(received)
	offset := raw.Round(ZoneStep)
	if d := raw - offset; d > Slack || d < -Slack || offset < minOffset || offset > maxOffset {
		return 0, false
	}
	return offset, true
}

// Resolve turns one P.T wall clock (local wall time read as if UTC) into UTC and records any
// live reading that changes the recorder's proven offset. With a known offset the time is
// wall minus known, including within Slack ahead of receipt. Only when that lies ahead of
// receipt by more than Slack is the known offset impossible: the message's own reading (when
// near a quarter hour) is used, else receipt. Three agreeing live readings in a row, each at
// least 30 s after the last counted one through the burst gate, change the proven offset in
// either direction, including below a declaration; after a declaration is first contradicted
// messages follow the old proven offset until three readings over a minute prove the new one.
// With nothing known and no usable reading the nearest quarter hour serves this message only,
// and the fallback zone is used when that is outside the real zones. A time derived from the
// receipt rather than the clock, such as one clamped to Slack ahead of receipt, is kept for
// that P.T so a repeated report gets the time the first one got, with or without a known
// offset and with other reports in between; each recorder keeps a small bounded number of
// them, oldest dropped first. A remembered time serves only when the current result is
// receipt-derived too, so a later offset that places P.T normally always wins.
func (b *Book) Resolve(ident string, wall, received time.Time) time.Time {
	if b == nil || wall.IsZero() {
		return received.UTC()
	}
	reading, readingOK := Reading(wall, received)
	b.mu.Lock()
	r := b.recs[ident]
	if r == nil {
		r = &recorder{}
		b.recs[ident] = r
	}
	var logLearn, logAhead, logBehind, logBack bool
	var was, ahead, behind time.Duration
	var warnDeclared, warnReading time.Duration
	warnContradiction := false
	changed := false
	backlog := r.seen > 0 && wall.Sub(r.gate.wall)-received.Sub(r.gate.recv) > backlogLead
	if readingOK {
		settled := r.hasDeclared && !r.hasProven && reading == r.declared ||
			r.hasProven && r.proven == reading
		if settled {
			r.seen = 0
		} else if backlog {
			r.candidate, r.seen, r.gate = reading, 1, liveGate{wall: wall, recv: received}
		} else if r.seen > 0 && r.candidate == reading {
			switch r.gate.check(wall, received) {
			case gateCount:
				r.seen++
			case gateRestart:
				r.seen = 1
			}
		} else {
			r.candidate, r.seen = reading, 1
			r.gate = liveGate{wall: wall, recv: received}
		}
		if !settled && r.seen >= agree {
			r.seen = 0
			if r.hasDeclared && reading == r.declared {
				if r.hasProven {
					was, r.hasProven, r.proven = r.proven, false, 0
					changed, logBack = true, true
				}
			} else if !r.hasProven || r.proven != reading {
				had := r.hasProven
				was = r.proven
				r.proven, r.hasProven = reading, true
				changed = true
				if !r.hasDeclared {
					logLearn = true
				} else if !had {
					if reading > r.declared {
						logAhead, ahead = true, reading-r.declared
					} else {
						logBehind, behind = true, r.declared-reading
					}
				}
			}
		}
	} else if backlog || r.seen > 0 && wall.After(r.gate.wall) {
		r.seen = 0
	}
	if logAhead || logBehind || logBack || r.hasProven || !r.hasDeclared {
		r.watch = burstWatch{}
	} else if alert, ok := r.watch.report(wall, received, reading, readingOK, r.declared); ok {
		warnDeclared, warnReading, warnContradiction = r.declared, alert, true
	}
	known, hasKnown := r.known()
	result := time.Time{}
	receiptDerived := false
	if hasKnown {
		at := wall.Add(-known).UTC()
		if at.After(received.Add(Slack)) {
			if readingOK {
				result = wall.Add(-reading).UTC()
			} else {
				result = received.UTC()
				receiptDerived = true
			}
		} else {
			result = at
		}
	} else if readingOK {
		result = wall.Add(-reading).UTC()
	} else {
		near := wall.Sub(received).Round(ZoneStep)
		if valid(near) {
			result = wall.Add(-near).UTC()
		} else {
			loc := b.fallback
			if loc == nil {
				loc = time.UTC
			}
			result = time.Date(wall.Year(), wall.Month(), wall.Day(), wall.Hour(),
				wall.Minute(), wall.Second(), wall.Nanosecond(), loc).UTC()
		}
	}
	if result.After(received.Add(Slack)) {
		result = received.Add(Slack).UTC()
		receiptDerived = true
	}
	if receiptDerived {
		if kept, ok := r.kept(wall); ok {
			result = kept
		} else {
			r.keep(wall, result)
		}
	}
	if result.After(received.Add(Slack)) {
		result = received.Add(Slack).UTC()
	}
	var saveErr error
	if changed {
		saveErr = b.save()
	}
	b.mu.Unlock()

	if saveErr != nil {
		slog.Warn("camera clocks not saved", slog.String("path", b.path), slog.Any("err", saveErr))
	}
	if logAhead {
		slog.Info("recorder clock ahead of declaration", slog.String("ident", ident), slog.Duration("ahead", ahead))
	}
	if logBehind {
		slog.Info("recorder clock behind declaration", slog.String("ident", ident), slog.Duration("behind", behind))
	}
	if logBack {
		slog.Info("recorder clock follows declaration", slog.String("ident", ident))
	}
	if warnContradiction {
		attrs := []any{
			slog.String("ident", ident),
			slog.String("declared", zone(warnDeclared).String()),
			slog.String("reading", zone(warnReading).String()),
		}
		if warnReading > warnDeclared {
			attrs = append(attrs, slog.Duration("ahead", warnReading-warnDeclared))
		} else {
			attrs = append(attrs, slog.Duration("behind", warnDeclared-warnReading))
		}
		slog.Warn("recorder clock keeps contradicting its declaration", attrs...)
	}
	if logLearn {
		attrs := []any{slog.String("ident", ident), slog.String("offset", zone(reading).String())}
		if was != 0 {
			attrs = append(attrs, slog.String("was", zone(was).String()))
		}
		slog.Info("camera clock learned", attrs...)
	}
	return result
}

// Declare records the zone the camera says its clock runs in.
func (b *Book) Declare(ident string, offset time.Duration) {
	if b == nil || !valid(offset) {
		return
	}
	b.mu.Lock()
	r := b.recs[ident]
	if r == nil {
		r = &recorder{}
		b.recs[ident] = r
	}
	if r.hasDeclared && r.declared == offset {
		b.mu.Unlock()
		return
	}
	had, was := r.hasDeclared, r.declared
	*r = recorder{declared: offset, hasDeclared: true}
	err := b.save()
	b.mu.Unlock()
	if err != nil {
		slog.Warn("camera clocks not saved", slog.String("path", b.path), slog.Any("err", err))
	}
	attrs := []any{slog.String("ident", ident), slog.String("offset", zone(offset).String())}
	if had {
		attrs = append(attrs, slog.String("was", zone(was).String()))
	}
	slog.Info("camera clock declared", attrs...)
}

// save writes beside the file and renames, so a crash mid-write leaves the last good copy.
func (b *Book) save() error {
	if b.path == "" {
		return nil
	}
	out := make(map[string]entry, len(b.recs))
	for ident, r := range b.recs {
		var e entry
		if r.hasDeclared {
			s := int(r.declared / time.Second)
			e.Declared = &s
		}
		if r.hasProven {
			s := int(r.proven / time.Second)
			e.Proven = &s
		}
		if e.Declared != nil || e.Proven != nil {
			out[ident] = e
		}
	}
	data, err := json.Marshal(out)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(b.path), 0o755); err != nil {
		return err
	}
	tmp := b.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, b.path)
}

func valid(offset time.Duration) bool {
	return offset%ZoneStep == 0 && offset >= minOffset && offset <= maxOffset
}

func zone(offset time.Duration) *time.Location {
	sign, d := "+", offset
	if d < 0 {
		sign, d = "-", -d
	}
	name := fmt.Sprintf("UTC%s%02d:%02d", sign, int(d/time.Hour), int(d%time.Hour/time.Minute))
	return time.FixedZone(name, int(offset/time.Second))
}
