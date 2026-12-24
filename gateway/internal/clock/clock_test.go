package clock

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math/rand"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

var shanghai = time.FixedZone("GMT+8", 8*3600)

const contradictionLog = "recorder clock keeps contradicting its declaration"

type capturedLog struct {
	level slog.Level
	msg   string
	attrs map[string]slog.Value
}

type logCapture struct {
	mu      sync.Mutex
	records []capturedLog
}

func (c *logCapture) Enabled(context.Context, slog.Level) bool { return true }

func (c *logCapture) Handle(_ context.Context, r slog.Record) error {
	attrs := make(map[string]slog.Value, r.NumAttrs())
	r.Attrs(func(a slog.Attr) bool {
		attrs[a.Key] = a.Value
		return true
	})
	c.mu.Lock()
	c.records = append(c.records, capturedLog{level: r.Level, msg: r.Message, attrs: attrs})
	c.mu.Unlock()
	return nil
}

func (c *logCapture) WithAttrs([]slog.Attr) slog.Handler { return c }
func (c *logCapture) WithGroup(string) slog.Handler      { return c }

func (c *logCapture) matching(msg string) []capturedLog {
	c.mu.Lock()
	defer c.mu.Unlock()
	var out []capturedLog
	for _, r := range c.records {
		if r.msg == msg {
			out = append(out, r)
		}
	}
	return out
}

func captureLogs(t *testing.T) *logCapture {
	t.Helper()
	c := &logCapture{}
	prev := slog.Default()
	slog.SetDefault(slog.New(c))
	t.Cleanup(func() { slog.SetDefault(prev) })
	return c
}

func TestADeclaredZoneIsKeptAcrossARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	b, _ := Open(path)
	b.Declare("cam", 2*time.Hour)
	b.Declare("cam", time.Hour)
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if off, ok := again.Offset("cam"); !ok || off != time.Hour {
		t.Fatalf("after a restart: %v %v, want the last declaration", off, ok)
	}
	if name := again.Loc("cam", shanghai).String(); name != "UTC+01:00" {
		t.Fatalf("zone %q", name)
	}
}

func TestOnlyWholeQuarterHoursInsideTheZonesAreTaken(t *testing.T) {
	b, _ := Open("")
	for _, bad := range []time.Duration{7 * time.Minute, 15 * time.Hour, -13 * time.Hour} {
		b.Declare("cam", bad)
	}
	if _, ok := b.Offset("cam"); ok {
		t.Fatal("an impossible zone was kept")
	}
	b.Declare("cam", 5*time.Hour+45*time.Minute)
	if name := b.Loc("cam", shanghai).String(); name != "UTC+05:45" {
		t.Fatalf("zone %q", name)
	}
}

func TestACameraThatStatesNothingIsReadInTheDefault(t *testing.T) {
	b, _ := Open("")
	if b.Loc("unknown", shanghai) != shanghai {
		t.Fatal("an unknown camera was not read in the default")
	}
	var nilBook *Book
	nilBook.Declare("x", time.Hour)
	if nilBook.Loc("x", shanghai) != shanghai {
		t.Fatal("nil book did not answer the default")
	}
}

// The build before this one guessed zones from traffic and wrote them as a bare number, a
// "learned" or a "pinned" key. None is kept: only what a camera declares is.
func TestGuessesFromAnOlderFileAreDropped(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	old := `{"a":3600,"b":{"learned":28800},"c":{"pinned":7200},"d":{"declared":3600}}`
	if err := os.WriteFile(path, []byte(old), 0o644); err != nil {
		t.Fatal(err)
	}
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, ident := range []string{"a", "b", "c"} {
		if _, ok := b.Offset(ident); ok {
			t.Errorf("%s kept a zone it never declared", ident)
		}
	}
	if off, ok := b.Offset("d"); !ok || off != time.Hour {
		t.Fatalf("a declaration was lost: %v %v", off, ok)
	}
}

func TestReadingLearnsEachZoneAfterThreeAgreeingLiveReports(t *testing.T) {
	for _, tc := range []struct {
		name   string
		offset time.Duration
	}{
		{"utc", 0},
		{"utc+3", 3 * time.Hour},
		{"utc+5:30", 5*time.Hour + 30*time.Minute},
		{"utc-5", -5 * time.Hour},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b, _ := Open("")
			recv := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
			for i := range 3 {
				at := recv.Add(time.Duration(i) * 30 * time.Second)
				b.Resolve("cam", at.Add(tc.offset), at)
			}
			if off, ok := b.Offset("cam"); !ok || off != tc.offset {
				t.Fatalf("offset %v %v, want %v", off, ok, tc.offset)
			}
		})
	}
}

func TestReadingIgnoresWaitedReportsAndUnsetClocks(t *testing.T) {
	b, _ := Open("")
	recv := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	for i := range 5 {
		at := recv.Add(time.Duration(i) * 10 * time.Second)
		// A report delayed seven minutes is not near a quarter hour, and a clock never set
		// is years from any zone.
		b.Resolve("late", at.Add(time.Hour).Add(-7*time.Minute), at)
		b.Resolve("unset", time.Date(2000, 1, 1, 0, 0, i, 0, time.UTC), at)
	}
	for _, ident := range []string{"late", "unset"} {
		if off, ok := b.Offset(ident); ok {
			t.Fatalf("%s learned %v", ident, off)
		}
	}
}

func TestALearnedOffsetIsSavedAndANewDeclarationClearsIt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	recv := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	for i := range 3 {
		at := recv.Add(time.Duration(i) * 30 * time.Second)
		b.Resolve("cam", at.Add(-11*time.Hour), at)
	}
	if off, ok := b.Offset("cam"); !ok || off != -11*time.Hour {
		t.Fatalf("temporary offset %v %v", off, ok)
	}
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if off, ok := again.Offset("cam"); !ok || off != -11*time.Hour {
		t.Fatalf("a learned offset did not survive a restart: %v %v, want -11h", off, ok)
	}
	// An older gateway reads only the declaration from the same file.
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var legacy map[string]struct {
		Declared *int `json:"declared"`
	}
	if err := json.Unmarshal(raw, &legacy); err != nil {
		t.Fatalf("an older reader cannot decode %s: %v", raw, err)
	}
	b.Declare("cam", 3*time.Hour)
	if off, ok := b.Offset("cam"); !ok || off != 3*time.Hour {
		t.Fatalf("declared zone did not win: %v %v", off, ok)
	}
	cleared, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if off, ok := cleared.Offset("cam"); !ok || off != 3*time.Hour {
		t.Fatalf("new declaration did not clear the proven offset: %v %v", off, ok)
	}
	clearedRaw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(clearedRaw), "proven") {
		t.Fatalf("a new declaration left the proven offset in %s", clearedRaw)
	}
}

func TestRandomRecorderTimelines(t *testing.T) {
	seeds := 300
	if raw := os.Getenv("N9M_CLOCK_SEEDS"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			t.Fatalf("N9M_CLOCK_SEEDS %q is not a positive number", raw)
		}
		seeds = n
	}
	zones := []time.Duration{
		-11 * time.Hour, -5 * time.Hour, -4 * time.Hour, 0,
		time.Hour, 2 * time.Hour, 3 * time.Hour,
		5*time.Hour + 30*time.Minute, 5*time.Hour + 45*time.Minute, 10 * time.Hour,
	}
	type msg struct {
		event, wall, recv time.Time
		epoch             int
		backlog           bool
	}
	path := filepath.Join(t.TempDir(), "clocks.json")
	for seed := int64(1); seed <= int64(seeds); seed++ {
		rng := rand.New(rand.NewSource(seed))
		_ = os.Remove(path)
		b, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		offset := zones[rng.Intn(len(zones))]
		declared := rng.Intn(2) == 0
		declaredZone := offset
		declareDelay := time.Duration(0)
		if declared {
			// A declared recorder's clock may run behind its declaration too.
			if rng.Intn(2) == 0 {
				behind := declaredZone - time.Hour
				if behind >= -12*time.Hour {
					offset = behind
				}
			}
			if rng.Intn(2) == 0 {
				// Frames can arrive before the configuration answer carrying OFS.
				declareDelay = time.Duration(1+rng.Intn(90)) * time.Second
			}
		}
		declaredActive := false
		if declared && declareDelay == 0 {
			b.Declare("cam", declaredZone)
			declaredActive = true
		}
		// One fixed reporting pace per recorder, from 1 s to 30 s.
		pace := time.Duration(1+rng.Intn(30)) * time.Second
		// Once the offset is right and the clock has not changed since, it must stay right and
		// every message must store its true time.
		stable := declaredActive && offset == declaredZone
		epoch := 0
		now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
		liveTime := time.Duration(0)
		const total = 25 * time.Minute
		nextChange := time.Duration(1+rng.Intn(3)) * time.Minute
		nextOutage := time.Duration(8+rng.Intn(8)) * time.Minute
		nextRestart := time.Duration(5+rng.Intn(15)) * time.Minute
		quietUntil := time.Duration(0)
		mustKnowAt := time.Duration(0)
		mustKnowWhy := ""
		if !stable {
			// A recorder with nothing right known yet must learn its zone from live traffic.
			quietUntil, mustKnowAt, mustKnowWhy = 3*time.Minute, 3*time.Minute, "start"
		}
		var backlog, recent []msg
		deliver := func(m msg) {
			got := b.Resolve("cam", m.wall, m.recv)
			if got.After(m.recv.Add(Slack)) {
				t.Fatalf("seed %d: stored %s more than slack ahead of receipt %s", seed, got, m.recv)
			}
			off, ok := b.Offset("cam")
			if stable {
				if !ok || off != offset {
					t.Fatalf("seed %d: offset changed from right %v to %v %v", seed, offset, off, ok)
				}
				if m.epoch == epoch && !got.Equal(m.event) {
					t.Fatalf("seed %d: stored %s, want true %s", seed, got, m.event)
				}
			}
			if m.epoch == epoch && ok && off == offset && !got.Equal(m.event) {
				t.Fatalf("seed %d: stored %s with right offset %v, want %s", seed, got, off, m.event)
			}
			if !m.backlog && m.epoch == epoch && ok && off == offset {
				stable = true
			}
		}
		for liveTime < total || mustKnowAt > 0 {
			if mustKnowAt > 0 && liveTime >= mustKnowAt {
				if off, ok := b.Offset("cam"); !ok || off != offset {
					t.Fatalf("seed %d: after %s at %v live time, not learned after 3m of live traffic: offset %v %v, want %v",
						seed, mustKnowWhy, mustKnowAt-3*time.Minute, off, ok, offset)
				}
				mustKnowAt = 0
			}
			if declared && !declaredActive && liveTime >= declareDelay {
				b.Declare("cam", declaredZone)
				declaredActive = true
				stable = false
				quietUntil = liveTime + 3*time.Minute
				mustKnowAt, mustKnowWhy = quietUntil, "declaration"
				if nextChange < liveTime+4*time.Minute {
					nextChange = liveTime + 4*time.Minute
				}
			}
			if liveTime < total && nextRestart >= 0 && liveTime >= nextRestart {
				beforeOff, beforeOK := b.Offset("cam")
				again, err := Open(path)
				if err != nil {
					t.Fatal(err)
				}
				afterOff, afterOK := again.Offset("cam")
				if beforeOK != afterOK || (beforeOK && beforeOff != afterOff) {
					t.Fatalf("seed %d: restart changed offset %v %v to %v %v", seed, beforeOff, beforeOK, afterOff, afterOK)
				}
				b = again
				nextRestart = -1
				if mustKnowAt > 0 || quietUntil > liveTime {
					quietUntil = liveTime + 3*time.Minute
					mustKnowAt, mustKnowWhy = quietUntil, "restart"
					if nextChange < liveTime+4*time.Minute {
						nextChange = liveTime + 4*time.Minute
					}
				}
			}
			if liveTime < total && liveTime >= nextChange {
				if declaredActive {
					// A declared recorder may run behind, on, or ahead of its declaration.
					choices := append([]time.Duration{}, zones...)
					choices = append(choices, declaredZone+time.Hour, declaredZone+2*time.Hour,
						declaredZone-time.Hour, declaredZone-2*time.Hour)
					for {
						chosen := choices[rng.Intn(len(choices))]
						if chosen != offset && chosen >= -12*time.Hour && chosen <= 13*time.Hour {
							offset = chosen
							break
						}
					}
				} else {
					delta := time.Hour
					if rng.Intn(2) == 0 {
						delta = -delta
					}
					if offset+delta < -12*time.Hour || offset+delta > 13*time.Hour {
						delta = -delta
					}
					offset += delta
				}
				epoch++
				stable = false
				quietUntil = liveTime + 3*time.Minute
				mustKnowAt, mustKnowWhy = quietUntil, "clock change"
				nextChange = liveTime + 4*time.Minute + time.Duration(rng.Intn(5))*time.Minute
			}
			if liveTime < total && liveTime >= nextOutage && liveTime >= quietUntil {
				// An outage of up to an hour, then the backlog drained 0 to 2 s apart.
				duration := time.Duration(1+rng.Intn(60)) * time.Minute
				end := now.Add(duration)
				for now.Before(end) {
					now = now.Add(pace)
					backlog = append(backlog, msg{
						event: now, wall: now.Add(offset), epoch: epoch, backlog: true,
					})
				}
				drain := time.Duration(rng.Intn(2001)) * time.Millisecond
				// A backlog drained at the pace it was recorded advances P.T and receipt
				// together, so it cannot be told from a clock change. Pause the invariant for
				// this drain and require live traffic to relearn the true zone after it.
				diff := pace - drain
				if diff < 0 {
					diff = -diff
				}
				if drain > 0 && diff*6 <= drain {
					stable = false
					quietUntil = liveTime + 3*time.Minute
					mustKnowAt, mustKnowWhy = quietUntil, "slow backlog drain"
					if nextChange < liveTime+4*time.Minute {
						nextChange = liveTime + 4*time.Minute
					}
				}
				recv := now
				for i := range backlog {
					backlog[i].recv = recv
					recv = recv.Add(drain)
					deliver(backlog[i])
				}
				backlog = nil
				now = recv
				nextOutage = liveTime + time.Duration(8+rng.Intn(8))*time.Minute
				continue
			}
			now = now.Add(pace)
			liveTime += pace
			latency := time.Duration(rng.Intn(6)) * time.Second
			m := msg{event: now, wall: now.Add(offset), recv: now.Add(latency), epoch: epoch}
			deliver(m)
			recent = append(recent, m)
			if len(recent) > 30 {
				recent = recent[len(recent)-30:]
			}
			// The recorder repeats an old P.T, or an alarm carries it, 3 to 8 times.
			if liveTime < total && liveTime >= quietUntil && rng.Intn(35) == 0 && len(recent) > 0 {
				old := recent[rng.Intn(len(recent))]
				repeats := 3 + rng.Intn(6)
				spacing := time.Duration(1+rng.Intn(30)) * time.Second
				recv := m.recv.Add(spacing)
				for range repeats {
					this := old
					this.recv = recv
					this.backlog = true
					deliver(this)
					recv = recv.Add(spacing)
				}
				if recv.After(now) {
					now = recv
				}
			}
		}
		// Periodic uploads: a right declaration must never be moved by a batch whose reports
		// arrive together. A backlog drained at the pace it was recorded, or an upload with one
		// delayed report or a short burst spanning no more than backlogLead with a quarter-hour-ish
		// delay, advances P.T and receipt together and cannot be told from a live clock change.
		up, err := Open("")
		if err != nil {
			t.Fatal(err)
		}
		zone := zones[rng.Intn(len(zones))]
		up.Declare("cam", zone)
		interval := time.Duration(5+rng.Intn(56)) * time.Minute
		newestAge := time.Duration(rng.Intn(11)) * time.Minute
		driftChoices := []time.Duration{0}
		for m := 2; m <= 10; m++ {
			driftChoices = append(driftChoices, time.Duration(m)*time.Minute, -time.Duration(m)*time.Minute)
		}
		drift := driftChoices[rng.Intn(len(driftChoices))]
		steps := []time.Duration{time.Second, 2 * time.Second, 3 * time.Second, 4 * time.Second,
			5 * time.Second, 6 * time.Second, 10 * time.Second, 30 * time.Second}
		step := steps[rng.Intn(len(steps))]
		n := max(int(interval/step), 1)
		start := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
		for u := range 3 {
			uploadAt := start.Add(time.Duration(u) * interval)
			for i := range n {
				event := uploadAt.Add(-newestAge - time.Duration(n-1-i)*step)
				up.Resolve("cam", event.Add(zone+drift), uploadAt)
				if off, ok := up.Offset("cam"); !ok || off != zone {
					t.Fatalf("seed %d: periodic upload moved right declaration %v to %v %v (step %v, drift %v, newest age %v, interval %v)",
						seed, zone, off, ok, step, drift, newestAge, interval)
				}
			}
		}
		// Seeded live traffic in pairs every 20 s, with an old stored report before each live
		// one every 10 s, and repeating the last position every 30 s with a new one every 3 to
		// 10 minutes: a right declaration stays and a clock behind or ahead is followed.
		patZone := zones[rng.Intn(len(zones))]
		patChoices := []time.Duration{patZone, patZone - time.Hour, patZone + time.Hour}
		patActual := patChoices[rng.Intn(len(patChoices))]
		repeatEvery := time.Duration(3+rng.Intn(8)) * time.Minute
		for _, pattern := range []string{"pairs", "old-live", "repeats"} {
			pb, err := Open("")
			if err != nil {
				t.Fatal(err)
			}
			pb.Declare("cam", patZone)
			if pattern == "pairs" {
				for p := range 8 {
					receipt := start.Add(time.Duration(p+1) * 20 * time.Second)
					for _, event := range []time.Time{receipt.Add(-10 * time.Second), receipt} {
						pb.Resolve("cam", event.Add(patActual), receipt)
					}
				}
			} else if pattern == "old-live" {
				for i := range 10 {
					receipt := start.Add(time.Duration(i) * 10 * time.Second)
					pb.Resolve("cam", receipt.Add(-7*time.Minute).Add(patActual), receipt)
					pb.Resolve("cam", receipt.Add(patActual), receipt)
				}
			} else {
				var last time.Time
				for tick := time.Duration(0); tick <= 3*repeatEvery; tick += 30 * time.Second {
					receipt := start.Add(tick)
					event := receipt
					if tick%repeatEvery != 0 {
						event = last
					} else {
						last = receipt
					}
					pb.Resolve("cam", event.Add(patActual), receipt)
				}
			}
			if off, ok := pb.Offset("cam"); !ok || off != patActual {
				t.Fatalf("seed %d: %s traffic left offset %v %v, want %v (declared %v)",
					seed, pattern, off, ok, patActual, patZone)
			}
		}
	}
}

func TestGroupedUploadsBehindDeclarationWarnOnce(t *testing.T) {
	const declared = 8 * time.Hour
	const actual = 3 * time.Hour
	logs := captureLogs(t)
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	b.Declare("cam", declared)
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	upload := func(uploadAt time.Time, zone time.Duration) {
		for i := range 30 {
			event := uploadAt.Add(-time.Duration(29-i) * 10 * time.Second)
			got := b.Resolve("cam", event.Add(zone), uploadAt)
			if want := event.Add(zone - declared); !got.Equal(want) {
				t.Fatalf("upload at %s stored %s, want %s", uploadAt, got, want)
			}
		}
		if off, ok := b.Offset("cam"); !ok || off != declared {
			t.Fatalf("upload at %s moved the declared zone to %v %v", uploadAt, off, ok)
		}
	}
	for u := range 5 {
		upload(base.Add(time.Duration(u)*5*time.Minute), actual)
	}
	if got := logs.matching("recorder clock behind declaration"); len(got) != 0 {
		t.Fatalf("official behind log emitted %d times, want 0", len(got))
	}
	warns := logs.matching(contradictionLog)
	if len(warns) != 1 {
		t.Fatalf("contradiction warnings %d, want 1", len(warns))
	}
	if warns[0].level != slog.LevelWarn {
		t.Fatalf("contradiction log level %s, want WARN", warns[0].level)
	}
	if got := warns[0].attrs["ident"].String(); got != "cam" {
		t.Fatalf("ident %q", got)
	}
	if got := warns[0].attrs["declared"].String(); got != "UTC+08:00" {
		t.Fatalf("declared %q", got)
	}
	if got := warns[0].attrs["reading"].String(); got != "UTC+03:00" {
		t.Fatalf("reading %q", got)
	}
	if got := warns[0].attrs["behind"].Duration(); got != 5*time.Hour {
		t.Fatalf("behind %v, want 5h", got)
	}
	// A right-zone head finalized by a later report resets the episode.
	upload(base.Add(25*time.Minute), declared)
	later := base.Add(25*time.Minute + 30*time.Second)
	b.Resolve("cam", later.Add(declared), later)
	if got := logs.matching(contradictionLog); len(got) != 1 {
		t.Fatalf("warnings after right-zone report %d, want 1", len(got))
	}
	for u := range 4 {
		upload(base.Add(30*time.Minute+time.Duration(u)*5*time.Minute), actual)
	}
	warns = logs.matching(contradictionLog)
	if len(warns) != 2 {
		t.Fatalf("contradiction warnings after reset %d, want 2", len(warns))
	}
	if got := logs.matching("recorder clock behind declaration"); len(got) != 0 {
		t.Fatalf("official behind log emitted %d times, want 0", len(got))
	}
}

func TestPeriodicRightZoneUploadsLogNoContradiction(t *testing.T) {
	const declared = 3 * time.Hour
	const interval = 15 * time.Minute
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	type tc struct {
		every     time.Duration
		newestAge time.Duration
		drift     time.Duration
	}
	var cases []tc
	for _, every := range []time.Duration{time.Second, 2 * time.Second, 5 * time.Second,
		6 * time.Second, 10 * time.Second, 30 * time.Second} {
		for _, age := range []time.Duration{0, 3 * time.Minute, 8 * time.Minute,
			15 * time.Minute, 30 * time.Minute, time.Hour, 2 * time.Hour} {
			cases = append(cases, tc{every: every, newestAge: age})
		}
	}
	cases = append(cases, tc{every: 30 * time.Second, newestAge: 0, drift: -3 * time.Minute})
	for _, c := range cases {
		name := fmt.Sprintf("every-%v/newest-%v/drift-%v", c.every, c.newestAge, c.drift)
		t.Run(name, func(t *testing.T) {
			logs := captureLogs(t)
			b, err := Open("")
			if err != nil {
				t.Fatal(err)
			}
			b.Declare("r", declared)
			n := int(interval / c.every)
			for u := range 4 {
				uploadAt := base.Add(time.Duration(u) * interval)
				for i := range n {
					event := uploadAt.Add(-c.newestAge - time.Duration(n-1-i)*c.every)
					wall := event.Add(declared + c.drift)
					if c.every == 30*time.Second && c.newestAge == 0 && c.drift == 0 && u == 0 && i == 0 {
						if r, ok := Reading(wall, uploadAt); !ok || r != declared-ZoneStep {
							t.Fatalf("oldest report reading %v %v, want declared-15m", r, ok)
						}
					}
					got := b.Resolve("r", wall, uploadAt)
					want := wall.Add(-declared)
					if !got.Equal(want) {
						t.Fatalf("upload %d report %d stored at %s, want %s", u, i, got, want)
					}
					if off, ok := b.Offset("r"); !ok || off != declared {
						t.Fatalf("upload %d report %d moved the declared zone to %v %v", u, i, off, ok)
					}
				}
			}
			if got := logs.matching(contradictionLog); len(got) != 0 {
				t.Fatalf("right-zone uploads logged %d contradiction warnings, want 0", len(got))
			}
		})
	}
}

// TestUploadBeyondContradictionBoundLogsOnce documents the calibration: a right-zone upload
// whose newest report is older than minContradiction looks behind by that lag, which no
// threshold can tell from a behind clock. It logs one warning per episode, while stored
// times and the offset stay as declared.
func TestUploadBeyondContradictionBoundLogsOnce(t *testing.T) {
	const declared = 3 * time.Hour
	const newestAge = 2*time.Hour + 15*time.Minute
	const interval = 15 * time.Minute
	const every = 30 * time.Second
	const count = 30
	logs := captureLogs(t)
	path := filepath.Join(t.TempDir(), "clocks.json")
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	b.Declare("r", declared)
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for u := range 4 {
		uploadAt := base.Add(time.Duration(u) * interval)
		for i := range count {
			event := uploadAt.Add(-newestAge - time.Duration(count-1-i)*every)
			wall := event.Add(declared)
			got := b.Resolve("r", wall, uploadAt)
			want := wall.Add(-declared)
			if !got.Equal(want) {
				t.Fatalf("upload %d report %d stored at %s, want %s", u, i, got, want)
			}
			if off, ok := b.Offset("r"); !ok || off != declared {
				t.Fatalf("upload %d report %d moved the declared zone to %v %v", u, i, off, ok)
			}
			if off, ok := b.Declared("r"); !ok || off != declared {
				t.Fatalf("upload %d report %d changed the declaration to %v %v", u, i, off, ok)
			}
		}
	}
	if got := logs.matching("recorder clock behind declaration"); len(got) != 0 {
		t.Fatalf("official behind log emitted %d times, want 0", len(got))
	}
	warns := logs.matching(contradictionLog)
	if len(warns) != 1 {
		t.Fatalf("contradiction warnings %d, want 1", len(warns))
	}
	if got := warns[0].attrs["declared"].String(); got != "UTC+03:00" {
		t.Fatalf("declared %q", got)
	}
	if got := warns[0].attrs["reading"].String(); got != "UTC+00:45" {
		t.Fatalf("reading %q", got)
	}
	if got := warns[0].attrs["behind"].Duration(); got != newestAge {
		t.Fatalf("behind %v, want %v", got, newestAge)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var saved map[string]entry
	if err := json.Unmarshal(raw, &saved); err != nil {
		t.Fatal(err)
	}
	if saved["r"].Proven != nil {
		t.Fatalf("a proven offset was saved: %s", raw)
	}
	if saved["r"].Declared == nil || *saved["r"].Declared != int(declared/time.Second) {
		t.Fatalf("declaration not kept: %s", raw)
	}
}

func TestSpacedLiveBehindReportsLogOnlyTheProof(t *testing.T) {
	const declared = 8 * time.Hour
	const actual = 3 * time.Hour
	logs := captureLogs(t)
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	b.Declare("cam", declared)
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for i := range 4 {
		at := base.Add(time.Duration(i) * 30 * time.Second)
		b.Resolve("cam", at.Add(actual), at)
	}
	if off, ok := b.Offset("cam"); !ok || off != actual {
		t.Fatalf("offset %v %v, want %v", off, ok, actual)
	}
	if got := logs.matching("recorder clock behind declaration"); len(got) != 1 {
		t.Fatalf("official behind logs %d, want 1", len(got))
	}
	if got := logs.matching(contradictionLog); len(got) != 0 {
		t.Fatalf("contradiction warnings %d, want 0", len(got))
	}
}

func TestNewDeclarationClearsContradictionEpisode(t *testing.T) {
	const declared = 8 * time.Hour
	const actual = 3 * time.Hour
	logs := captureLogs(t)
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	b.Declare("cam", declared)
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	upload := func(uploadAt time.Time) {
		for i := range 30 {
			event := uploadAt.Add(-time.Duration(29-i) * 10 * time.Second)
			b.Resolve("cam", event.Add(actual), uploadAt)
		}
	}
	for u := range 4 {
		upload(base.Add(time.Duration(u) * 5 * time.Minute))
	}
	if got := logs.matching(contradictionLog); len(got) != 1 {
		t.Fatalf("contradiction warnings %d, want 1", len(got))
	}
	b.Declare("cam", 7*time.Hour)
	for u := range 3 {
		upload(base.Add(time.Duration(20+5*u) * time.Minute))
	}
	if got := logs.matching(contradictionLog); len(got) != 1 {
		t.Fatalf("warnings after three uploads and a new declaration %d, want 1", len(got))
	}
	upload(base.Add(35 * time.Minute))
	warns := logs.matching(contradictionLog)
	if len(warns) != 2 {
		t.Fatalf("contradiction warnings after the second episode %d, want 2", len(warns))
	}
	if got := warns[1].attrs["declared"].String(); got != "UTC+07:00" {
		t.Fatalf("declared %q", got)
	}
	if got := warns[1].attrs["reading"].String(); got != "UTC+03:00" {
		t.Fatalf("reading %q", got)
	}
	if got := warns[1].attrs["behind"].Duration(); got != 4*time.Hour {
		t.Fatalf("behind %v, want 4h", got)
	}
}

func TestDenseBacklogDoesNotTeachAWrongOffset(t *testing.T) {
	for _, every := range []time.Duration{1, 2, 5, 10, 30} {
		for _, drain := range []time.Duration{0, 100 * time.Millisecond, time.Second, 2 * time.Second} {
			for _, declared := range []bool{false, true} {
				name := fmt.Sprintf("every-%ds/drain-%v/declared-%v", int(every), drain, declared)
				t.Run(name, func(t *testing.T) {
					b, err := Open("")
					if err != nil {
						t.Fatal(err)
					}
					const offset = 3 * time.Hour
					at := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
					if declared {
						b.Declare("r", offset)
					}
					for range 8 {
						b.Resolve("r", at.Add(offset), at)
						at = at.Add(30 * time.Second)
					}
					if off, ok := b.Offset("r"); !ok || off != offset {
						t.Fatalf("initial offset %v %v, want %v", off, ok, offset)
					}
					n := int(40 * time.Minute / (every * time.Second))
					recv := at.Add(40 * time.Minute)
					wrong := 0
					for i := range n {
						ev := at.Add(time.Duration(i) * every * time.Second)
						if ev.After(recv) {
							break
						}
						if !b.Resolve("r", ev.Add(offset), recv).Equal(ev) {
							wrong++
						}
						recv = recv.Add(drain)
					}
					if wrong != 0 {
						t.Fatalf("%d messages stored at a wrong time", wrong)
					}
					if off, ok := b.Offset("r"); !ok || off != offset {
						t.Fatalf("backlog taught offset %v %v, want %v", off, ok, offset)
					}
				})
			}
		}
	}
}

func TestUnlearnedRecorderUsesItsReadingUntilAMinuteOfLiveTraffic(t *testing.T) {
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	const offset = 3 * time.Hour
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for i := range 7 {
		at := base.Add(time.Duration(i) * 10 * time.Second)
		got := b.Resolve("r", at.Add(offset), at)
		if !got.Equal(at) {
			t.Fatalf("message %d inside the first minute stored at %s, want %s", i, got, at)
		}
		if i < 6 {
			if off, ok := b.Offset("r"); ok {
				t.Fatalf("learned %v after only %d seconds of live traffic", off, i*10)
			}
		}
	}
	if off, ok := b.Offset("r"); !ok || off != offset {
		t.Fatalf("offset after a minute %v %v, want %v", off, ok, offset)
	}
}

func TestRepeatedOldReadingBeforeLearningDoesNoWorse(t *testing.T) {
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	oldWall := base.Add(3 * time.Hour)
	if got := b.Resolve("r", oldWall, base); !got.Equal(base) {
		t.Fatalf("live message stored at %s, want %s", got, base)
	}
	recv := base.Add(29 * time.Minute)
	for range 5 {
		got := b.Resolve("r", oldWall, recv)
		if got.After(recv.Add(Slack)) {
			t.Fatalf("repeated old P.T stored %s more than slack ahead of receipt %s", got, recv)
		}
		recv = recv.Add(10 * time.Second)
	}
	if off, ok := b.Offset("r"); ok && off != 3*time.Hour {
		t.Fatalf("repeated old P.T taught wrong offset %v", off)
	}
}

func TestDeclaredClockBehindDeclarationIsLearned(t *testing.T) {
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	const declared = 8 * time.Hour
	const behind = 3 * time.Hour
	b.Declare("cam", declared)
	base := time.Date(2026, 12, 23, 12, 40, 0, 0, time.UTC)
	for i := range 4 {
		at := base.Add(time.Duration(i) * 30 * time.Second)
		got := b.Resolve("cam", at.Add(behind), at)
		if i < 2 {
			// The declaration is still trusted until three live readings prove otherwise.
			want := at.Add(behind - declared)
			if !got.Equal(want) {
				t.Fatalf("message %d at %s, want declared reading %s", i, got, want)
			}
		}
		if i >= 2 && !got.Equal(at) {
			t.Fatalf("message after proof at %s, want %s", got, at)
		}
	}
	if off, ok := b.Offset("cam"); !ok || off != behind {
		t.Fatalf("offset %v %v, want clock behind at %v", off, ok, behind)
	}
}

func TestDeclaredBehindDenseBacklogKeepsEveryTime(t *testing.T) {
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	const declared = 4 * time.Hour
	const offset = 3 * time.Hour
	b.Declare("r", declared)
	at := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for range 8 {
		b.Resolve("r", at.Add(offset), at)
		at = at.Add(30 * time.Second)
	}
	if off, ok := b.Offset("r"); !ok || off != offset {
		t.Fatalf("initial offset %v %v, want clock behind declaration at %v", off, ok, offset)
	}
	recv := at.Add(40 * time.Minute)
	for i := range 40 * 60 {
		ev := at.Add(time.Duration(i) * time.Second)
		if ev.After(recv) {
			break
		}
		if got := b.Resolve("r", ev.Add(offset), recv); !got.Equal(ev) {
			t.Fatalf("backlog message %d at %s, want %s", i, got, ev)
		}
		recv = recv.Add(time.Second)
	}
	if off, ok := b.Offset("r"); !ok || off != offset {
		t.Fatalf("backlog changed offset to %v %v, want %v", off, ok, offset)
	}
}

func TestRepeatWithinSlackAheadKeepsItsTime(t *testing.T) {
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	b.Declare("cam", 3*time.Hour)
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	wall := base.Add(3*time.Hour + 20*time.Second)
	want := base.Add(20 * time.Second)
	for i := range 3 {
		recv := base.Add(time.Duration(i) * 5 * time.Second)
		got := b.Resolve("cam", wall, recv)
		if !got.Equal(want) {
			t.Fatalf("repeat %d stored at %s, want %s", i, got, want)
		}
		if got.Sub(recv) > Slack {
			t.Fatalf("repeat %d stored %v ahead of receipt, more than slack", i, got.Sub(recv))
		}
	}
}

func TestFarAheadWithoutReadingKeepsSameReceiptOnRepeat(t *testing.T) {
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	b.Declare("cam", 3*time.Hour)
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	wall := base.Add(3*time.Hour + 5*time.Minute)
	first := b.Resolve("cam", wall, base)
	if !first.Equal(base) {
		t.Fatalf("far-ahead message stored at %s, want receipt %s", first, base)
	}
	for i := range 3 {
		recv := base.Add(time.Duration(i+1) * 5 * time.Second)
		got := b.Resolve("cam", wall, recv)
		if !got.Equal(first) {
			t.Fatalf("repeat %d stored at %s, want %s as before", i, got, first)
		}
	}
}

func TestRepeatedFarAheadPTKeepsFirstTimeWithReportsBetween(t *testing.T) {
	const zone = 3 * time.Hour
	const drift = 5 * time.Minute
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	check := func(t *testing.T, b *Book, start time.Time) {
		t.Helper()
		wall := start.Add(zone + drift)
		first := b.Resolve("cam", wall, start)
		if !first.Equal(start) {
			t.Fatalf("first stored at %s, want receipt %s", first, start)
		}
		// An ordinary position between the sends is far ahead too and used to replace
		// the one remembered P.T.
		for _, gap := range []time.Duration{2 * time.Second, 7 * time.Second} {
			recv := start.Add(gap)
			b.Resolve("cam", recv.Add(zone+drift), recv)
			repeat := recv.Add(3 * time.Second)
			if got := b.Resolve("cam", wall, repeat); !got.Equal(first) {
				t.Fatalf("repeat at %s stored at %s, want %s as before", repeat, got, first)
			}
		}
		if off, ok := b.Offset("cam"); !ok || off != zone {
			t.Fatalf("offset changed to %v %v, want %v", off, ok, zone)
		}
	}
	for _, tc := range []struct {
		name  string
		start func(t *testing.T, b *Book) time.Time
	}{
		{"declared", func(t *testing.T, b *Book) time.Time {
			b.Declare("cam", zone)
			return base
		}},
		{"learned", func(t *testing.T, b *Book) time.Time {
			for i := range 3 {
				at := base.Add(time.Duration(i) * 30 * time.Second)
				b.Resolve("cam", at.Add(zone), at)
			}
			if off, ok := b.Offset("cam"); !ok || off != zone {
				t.Fatalf("did not learn %v: %v %v", zone, off, ok)
			}
			return base.Add(5 * time.Minute)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b, err := Open("")
			if err != nil {
				t.Fatal(err)
			}
			check(t, b, tc.start(t, b))
		})
	}
	t.Run("no-zone-near", func(t *testing.T) {
		b, err := Open("")
		if err != nil {
			t.Fatal(err)
		}
		wall := base.Add(zone + drift)
		first := b.Resolve("cam", wall, base)
		if want := base.Add(Slack); !first.Equal(want) {
			t.Fatalf("first stored at %s, want %s", first, want)
		}
		for _, gap := range []time.Duration{2 * time.Second, 7 * time.Second} {
			recv := base.Add(gap)
			b.Resolve("cam", recv.Add(zone+drift), recv)
			repeat := recv.Add(3 * time.Second)
			if got := b.Resolve("cam", wall, repeat); !got.Equal(first) {
				t.Fatalf("repeat at %s stored at %s, want %s as before", repeat, got, first)
			}
		}
		if off, ok := b.Offset("cam"); ok {
			t.Fatalf("no-zone reports learned %v", off)
		}
	})
	t.Run("no-zone-fallback", func(t *testing.T) {
		b, err := Open("")
		if err != nil {
			t.Fatal(err)
		}
		b.SetFallback(shanghai)
		wall := base.Add(15 * time.Hour)
		first := b.Resolve("cam", wall, base)
		if want := base.Add(Slack); !first.Equal(want) {
			t.Fatalf("first stored at %s, want %s", first, want)
		}
		for _, gap := range []time.Duration{2 * time.Second, 7 * time.Second} {
			recv := base.Add(gap)
			b.Resolve("cam", recv.Add(15*time.Hour), recv)
			repeat := recv.Add(3 * time.Second)
			if got := b.Resolve("cam", wall, repeat); !got.Equal(first) {
				t.Fatalf("repeat at %s stored at %s, want %s as before", repeat, got, first)
			}
		}
	})
}

func TestRepeatedPTFollowsLearnedOffsetInsteadOfStaleReceiptTime(t *testing.T) {
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	const zone = 3 * time.Hour
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	wall := base.Add(zone + 5*time.Minute)
	first := b.Resolve("cam", wall, base)
	if want := base.Add(Slack); !first.Equal(want) {
		t.Fatalf("first stored at %s, want %s", first, want)
	}
	for i := range 3 {
		at := base.Add(10*time.Minute + time.Duration(i)*30*time.Second)
		b.Resolve("cam", at.Add(zone), at)
	}
	if off, ok := b.Offset("cam"); !ok || off != zone {
		t.Fatalf("offset %v %v, want %v", off, ok, zone)
	}
	recv := base.Add(12 * time.Minute)
	got := b.Resolve("cam", wall, recv)
	if want := wall.Add(-zone); !got.Equal(want) {
		t.Fatalf("repeat stored at %s, want clock time %s", got, want)
	}
}

func TestRepeatedPTMemoryIsBoundedPerRecorder(t *testing.T) {
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	const zone = 3 * time.Hour
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	b.Declare("a", zone)
	b.Declare("b", zone)
	var walls, times []time.Time
	for i := range repeatMemory + 1 {
		recv := base.Add(time.Duration(i) * 5 * time.Second)
		wall := base.Add(zone + 5*time.Minute + time.Duration(i)*15*time.Minute)
		got := b.Resolve("a", wall, recv)
		if !got.Equal(recv) {
			t.Fatalf("report %d stored at %s, want receipt %s", i, got, recv)
		}
		walls = append(walls, wall)
		times = append(times, got)
	}
	otherWall := base.Add(zone + 5*time.Minute)
	other := b.Resolve("b", otherWall, base)
	if !other.Equal(base) {
		t.Fatalf("other recorder stored at %s, want %s", other, base)
	}
	later := base.Add(2 * time.Minute)
	if got := b.Resolve("a", walls[0], later); !got.Equal(later) {
		t.Fatalf("evicted P.T stored at %s, want receipt %s", got, later)
	}
	if got := b.Resolve("a", walls[len(walls)-1], later.Add(5*time.Second)); !got.Equal(times[len(times)-1]) {
		t.Fatalf("newest P.T stored at %s, want %s as before", got, times[len(times)-1])
	}
	if got := b.Resolve("b", otherWall, later); !got.Equal(other) {
		t.Fatalf("other recorder forgot its P.T: stored %s, want %s", got, other)
	}
}

func TestNearestQuarterWithoutLearning(t *testing.T) {
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	b.SetFallback(shanghai)
	const zone = 3 * time.Hour
	base := time.Date(2026, 12, 23, 13, 40, 0, 0, time.UTC)
	for i := range 5 {
		recv := base.Add(time.Duration(i) * 10 * time.Second)
		// The camera runs a little slow: no reading fits Slack, so the nearest quarter serves
		// only this message without being learned.
		got := b.Resolve("slow", recv.Add(zone-3*time.Minute), recv)
		want := recv.Add(-3 * time.Minute)
		if !got.Equal(want) {
			t.Fatalf("slow message %d stored at %s, want nearest quarter %s", i, got, want)
		}
		if off, ok := b.Offset("slow"); ok {
			t.Fatalf("a near-quarter guess was learned as %v", off)
		}
	}
	// A clock during the same window but no real zone falls back to the default.
	got := b.Resolve("unset", time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC), base)
	if want := time.Date(1999, 12, 31, 16, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("unset clock stored at %s, want fallback zone %s", got, want)
	}
}

func TestSavedProvenOffsetRoundTripsAndSurvivesAnotherResolve(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	recv := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	for i := range 3 {
		at := recv.Add(time.Duration(i) * 30 * time.Second)
		b.Resolve("cam", at.Add(-11*time.Hour), at)
	}
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	late := recv.Add(10 * time.Minute)
	want := late.Add(-95 * time.Minute)
	got := again.Resolve("cam", want.Add(-11*time.Hour), late)
	if !got.Equal(want) {
		t.Fatalf("late message after restart stored at %s, want %s", got, want)
	}
	if off, ok := again.Offset("cam"); !ok || off != -11*time.Hour {
		t.Fatalf("offset after restart %v %v, want -11h", off, ok)
	}
}

func TestSavedFileChangesOnlyWhenAValueChanges(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	b.Declare("cam", 3*time.Hour)
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	old := time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for i := range 4 {
		at := base.Add(time.Duration(i) * 30 * time.Second)
		b.Resolve("cam", at.Add(3*time.Hour), base.Add(time.Duration(i)*30*time.Second))
	}
	stat, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if !stat.ModTime().Equal(old) {
		t.Fatalf("the file was rewritten without a change: %v -> %v (size was %d)", old, stat.ModTime(), info.Size())
	}
	// A proven offset is a change and is written beside the declaration.
	b2, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	path2 := filepath.Join(t.TempDir(), "clocks.json")
	b2, err = Open(path2)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 3 {
		at := base.Add(time.Duration(i) * 30 * time.Second)
		b2.Resolve("cam", at.Add(-5*time.Hour), at)
	}
	raw, err := os.ReadFile(path2)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"proven"`) {
		t.Fatalf("proven offset was not written: %s", raw)
	}
}

func TestSavedDeclarationAndProvenAreBothLoaded(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	b.Declare("cam", time.Hour)
	recv := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	for i := range 3 {
		at := recv.Add(time.Duration(i) * 30 * time.Second)
		b.Resolve("cam", at.Add(2*time.Hour), at)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"declared"`) || !strings.Contains(string(raw), `"proven"`) {
		t.Fatalf("declaration and proven offset not saved together: %s", raw)
	}
	var legacy map[string]struct {
		Declared *int `json:"declared"`
	}
	if err := json.Unmarshal(raw, &legacy); err != nil || legacy["cam"].Declared == nil || *legacy["cam"].Declared != 3600 {
		t.Fatalf("an older reader did not keep the declaration: %s (%v)", raw, err)
	}
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if off, ok := again.Declared("cam"); !ok || off != time.Hour {
		t.Fatalf("declared %v %v, want 1h", off, ok)
	}
	if off, ok := again.Offset("cam"); !ok || off != 2*time.Hour {
		t.Fatalf("proven offset loaded as %v %v, want 2h", off, ok)
	}
	late := recv.Add(90 * time.Minute)
	want := late.Add(-90 * time.Minute)
	if got := again.Resolve("cam", want.Add(2*time.Hour), late); !got.Equal(want) {
		t.Fatalf("late message after restart at %s, want %s", got, want)
	}
}

func TestPeriodicUploadsDoNotMoveDeclaredZone(t *testing.T) {
	const declared = 3 * time.Hour
	const interval = 15 * time.Minute
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	type tc struct {
		every     time.Duration
		newestAge time.Duration
		drift     time.Duration
	}
	var cases []tc
	for _, every := range []time.Duration{time.Second, 2 * time.Second, 5 * time.Second,
		6 * time.Second, 10 * time.Second, 30 * time.Second} {
		for _, age := range []time.Duration{0, 3 * time.Minute, 8 * time.Minute} {
			cases = append(cases, tc{every: every, newestAge: age})
		}
	}
	cases = append(cases, tc{every: 30 * time.Second, newestAge: 0, drift: -3 * time.Minute})
	for _, c := range cases {
		name := fmt.Sprintf("every-%v/newest-%v/drift-%v", c.every, c.newestAge, c.drift)
		t.Run(name, func(t *testing.T) {
			b, err := Open("")
			if err != nil {
				t.Fatal(err)
			}
			b.Declare("r", declared)
			n := int(interval / c.every)
			for u := range 4 {
				uploadAt := base.Add(time.Duration(u) * interval)
				for i := range n {
					event := uploadAt.Add(-c.newestAge - time.Duration(n-1-i)*c.every)
					wall := event.Add(declared + c.drift)
					got := b.Resolve("r", wall, uploadAt)
					want := wall.Add(-declared)
					if !got.Equal(want) {
						t.Fatalf("upload %d report %d stored at %s, want %s", u, i, got, want)
					}
					if off, ok := b.Offset("r"); !ok || off != declared {
						t.Fatalf("upload %d report %d moved the declared zone to %v %v", u, i, off, ok)
					}
				}
			}
		})
	}
}

func TestShortSpanUploadsStayPut(t *testing.T) {
	for _, tc := range []struct {
		name     string
		count    int
		every    time.Duration
		newest   time.Duration
		interval time.Duration
	}{
		{"two-10s-apart-5m", 2, 10 * time.Second, 3 * time.Minute, 5 * time.Minute},
		{"two-10s-apart-15m", 2, 10 * time.Second, 3 * time.Minute, 15 * time.Minute},
		{"ten-1s-apart-5m", 10, time.Second, 3 * time.Minute, 5 * time.Minute},
		{"ten-1s-apart-15m", 10, time.Second, 3 * time.Minute, 15 * time.Minute},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b, err := Open("")
			if err != nil {
				t.Fatal(err)
			}
			b.Declare("r", 3*time.Hour)
			base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
			for u := range 4 {
				uploadAt := base.Add(time.Duration(u) * tc.interval)
				for i := range tc.count {
					event := uploadAt.Add(-tc.newest - time.Duration(tc.count-1-i)*tc.every)
					b.Resolve("r", event.Add(3*time.Hour), uploadAt)
					if off, ok := b.Offset("r"); !ok || off != 3*time.Hour {
						t.Fatalf("short upload moved the zone to %v %v", off, ok)
					}
				}
			}
		})
	}
}

func TestLiveClockBehindWithBurstyTrafficIsFollowed(t *testing.T) {
	const declared = 3 * time.Hour
	const actual = 2 * time.Hour
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	t.Run("plain-30s", func(t *testing.T) {
		b, err := Open("")
		if err != nil {
			t.Fatal(err)
		}
		b.Declare("r", declared)
		for i := range 4 {
			at := base.Add(time.Duration(i) * 30 * time.Second)
			b.Resolve("r", at.Add(actual), at)
		}
		if off, ok := b.Offset("r"); !ok || off != actual {
			t.Fatalf("offset %v %v, want %v", off, ok, actual)
		}
	})
	t.Run("pairs-every-20s", func(t *testing.T) {
		b, err := Open("")
		if err != nil {
			t.Fatal(err)
		}
		b.Declare("r", declared)
		for p := range 8 {
			receipt := base.Add(time.Duration(p+1) * 20 * time.Second)
			for _, event := range []time.Time{receipt.Add(-10 * time.Second), receipt} {
				b.Resolve("r", event.Add(actual), receipt)
			}
		}
		if off, ok := b.Offset("r"); !ok || off != actual {
			t.Fatalf("offset %v %v, want %v", off, ok, actual)
		}
	})
	t.Run("old-before-each-live", func(t *testing.T) {
		b, err := Open("")
		if err != nil {
			t.Fatal(err)
		}
		b.Declare("r", declared)
		for i := range 10 {
			receipt := base.Add(time.Duration(i) * 10 * time.Second)
			oldEvent := receipt.Add(-7 * time.Minute)
			b.Resolve("r", oldEvent.Add(actual), receipt)
			b.Resolve("r", receipt.Add(actual), receipt)
		}
		if off, ok := b.Offset("r"); !ok || off != actual {
			t.Fatalf("offset %v %v, want %v", off, ok, actual)
		}
	})
	for _, every := range []time.Duration{3 * time.Minute, 5 * time.Minute, 10 * time.Minute} {
		t.Run("repeats-every-30s-new-every-"+every.String(), func(t *testing.T) {
			b, err := Open("")
			if err != nil {
				t.Fatal(err)
			}
			b.Declare("r", declared)
			var last time.Time
			for tick := time.Duration(0); tick <= 3*every; tick += 30 * time.Second {
				receipt := base.Add(tick)
				event := receipt
				if tick%every != 0 {
					event = last
				} else {
					last = receipt
				}
				b.Resolve("r", event.Add(actual), receipt)
			}
			if off, ok := b.Offset("r"); !ok || off != actual {
				t.Fatalf("offset %v %v, want %v", off, ok, actual)
			}
		})
	}
}
func TestLiveClockBehindAndAheadOfDeclarationIsFollowed(t *testing.T) {
	for _, tc := range []struct {
		name   string
		actual time.Duration
	}{
		{"behind", 2 * time.Hour},
		{"ahead", 4 * time.Hour},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b, err := Open("")
			if err != nil {
				t.Fatal(err)
			}
			b.Declare("r", 3*time.Hour)
			base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
			for i := range 4 {
				at := base.Add(time.Duration(i) * 30 * time.Second)
				got := b.Resolve("r", at.Add(tc.actual), at)
				if i >= 2 && !got.Equal(at) {
					t.Fatalf("live report %d stored at %s, want %s", i, got, at)
				}
			}
			if off, ok := b.Offset("r"); !ok || off != tc.actual {
				t.Fatalf("offset %v %v, want %v", off, ok, tc.actual)
			}
		})
	}
}
