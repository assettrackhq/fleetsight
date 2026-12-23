package clock

import (
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

var shanghai = time.FixedZone("GMT+8", 8*3600)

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

func TestALearnedOffsetIsNotSavedAndADeclaredZoneWins(t *testing.T) {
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
	if off, ok := again.Offset("cam"); ok {
		t.Fatalf("a learned offset survived a restart: %v", off)
	}
	b.Declare("cam", 3*time.Hour)
	if off, ok := b.Offset("cam"); !ok || off != 3*time.Hour {
		t.Fatalf("declared zone did not win: %v %v", off, ok)
	}
	for i := range 5 {
		at := recv.Add(time.Duration(i) * 10 * time.Second)
		b.Resolve("cam", at.Add(-11*time.Hour), at)
	}
	if off, _ := b.Offset("cam"); off != 3*time.Hour {
		t.Fatalf("a live report overrode the declared zone with %v", off)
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
	for seed := int64(1); seed <= int64(seeds); seed++ {
		rng := rand.New(rand.NewSource(seed))
		b, err := Open("")
		if err != nil {
			t.Fatal(err)
		}
		offset := zones[rng.Intn(len(zones))]
		declared := rng.Intn(2) == 0
		declaredZone := offset
		if declared {
			b.Declare("cam", offset)
		}
		// One fixed reporting pace per recorder, from 1 s to 30 s.
		pace := time.Duration(1+rng.Intn(30)) * time.Second
		// Once the offset is right and the clock has not changed since, it must stay right and
		// every message must store its true time. A declared recorder is right from the start.
		stable := declared
		epoch := 0
		now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
		liveTime := time.Duration(0)
		const total = 25 * time.Minute
		nextChange := time.Duration(1+rng.Intn(3)) * time.Minute
		nextOutage := time.Duration(8+rng.Intn(8)) * time.Minute
		quietUntil := time.Duration(0)
		mustKnowAt := time.Duration(0)
		mustKnowWhy := ""
		if !declared {
			// An undeclared recorder must learn its zone from live traffic at the start too.
			quietUntil, mustKnowAt, mustKnowWhy = 3*time.Minute, 3*time.Minute, "start"
		}
		var backlog, recent []msg
		deliver := func(m msg) {
			got := b.Resolve("cam", m.wall, m.recv)
			if got.After(m.recv) {
				t.Fatalf("seed %d: stored %s ahead of receipt %s", seed, got, m.recv)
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
			if liveTime < total && liveTime >= nextChange {
				if declared {
					// A declared recorder's clock stays on its declaration or ahead of it.
					choices := []time.Duration{declaredZone, declaredZone + time.Hour, declaredZone + 2*time.Hour}
					for {
						if chosen := choices[rng.Intn(len(choices))]; chosen != offset {
							offset = chosen
							break
						}
					}
				} else {
					delta := time.Hour
					if rng.Intn(2) == 0 {
						delta = -delta
					}
					if offset+delta < -11*time.Hour || offset+delta > 13*time.Hour {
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
		if got.After(recv) {
			t.Fatalf("repeated old P.T stored %s ahead of receipt %s", got, recv)
		}
		recv = recv.Add(10 * time.Second)
	}
	if off, ok := b.Offset("r"); ok && off != 3*time.Hour {
		t.Fatalf("repeated old P.T taught wrong offset %v", off)
	}
}
