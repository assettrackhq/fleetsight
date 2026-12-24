package n9mlink

import (
	"fmt"
	"log/slog"
	"path/filepath"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/contract"
)

type fixedClock struct {
	mu sync.Mutex
	at time.Time
}

func (c *fixedClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.at
}

func (c *fixedClock) set(t time.Time) {
	c.mu.Lock()
	c.at = t
	c.mu.Unlock()
}

func waitPositions(t *testing.T, plat *platform, n int) []contract.Position {
	t.Helper()
	eventually(t, "positions to arrive", func() bool { return len(plat.positions()) >= n })
	return plat.positions()
}

// Test the production sequence on a recorder with no declared zone: a fix, an alarm whose
// CURRENTTIME is UTC and copies the last fix, a message without a fix, then another fix.
// The alarm must not teach a zero offset and every row must stay at its true UTC time.
func TestN9MSequenceWithoutDeclaredZoneKeepsUTC(t *testing.T) {
	t.Parallel()
	clk := &fixedClock{at: time.Date(2026, 12, 23, 9, 8, 42, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	c, _ := connectTestRecorder(t, addr)

	sendJSON(t, c, `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":1},"P":{"C":100,"H":0,"J":"151.209290","S":0,"T":"20261223120842","V":0,"W":"-33.868820"}},"SESSION":"s1"}`)
	got := waitPositions(t, plat, 1)
	if !got[0].OccurredAt.Equal(time.Date(2026, 12, 23, 9, 8, 42, 0, time.UTC)) {
		t.Fatalf("fix at %s", got[0].OccurredAt)
	}
	if !got[0].UTC {
		t.Fatal("an N9M position reached the sink without its UTC mark")
	}

	clk.set(time.Date(2026, 12, 23, 9, 8, 53, 0, time.UTC))
	alarmAt := time.Date(2026, 12, 23, 9, 8, 53, 0, time.UTC)
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", alarmAt.Unix(), "", ""))
	got = waitPositions(t, plat, 2)
	if !got[1].OccurredAt.Equal(alarmAt.Add(101 * time.Millisecond)) {
		t.Fatalf("alarm at %s, want %s", got[1].OccurredAt, alarmAt.Add(101*time.Millisecond))
	}
	if off, ok := books.Offset("00D204C553"); ok {
		t.Fatalf("an alarm taught offset %v", off)
	}

	clk.set(time.Date(2026, 12, 23, 9, 9, 13, 0, time.UTC))
	sendJSON(t, c, syntheticIOPositionFrame("20261223120913", 1))
	got = waitPositions(t, plat, 3)
	if !got[2].OccurredAt.Equal(time.Date(2026, 12, 23, 9, 9, 13, 0, time.UTC)) {
		t.Fatalf("no-fix position at %s", got[2].OccurredAt)
	}

	clk.set(time.Date(2026, 12, 23, 9, 9, 59, 0, time.UTC))
	sendJSON(t, c, `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":1},"P":{"C":200,"H":0,"J":"151.209290","S":0,"T":"20261223120959","V":0,"W":"-33.868820"}},"SESSION":"s1"}`)
	got = waitPositions(t, plat, 4)
	if !got[3].OccurredAt.Equal(time.Date(2026, 12, 23, 9, 9, 59, 0, time.UTC)) {
		t.Fatalf("second fix at %s", got[3].OccurredAt)
	}
	eventually(t, "the learned offset to agree on UTC+3", func() bool {
		off, ok := books.Offset("00D204C553")
		return ok && off == 3*time.Hour
	})
}

func TestN9MDeclaredZoneCoversUTCAndHalfAndWesternZones(t *testing.T) {
	t.Parallel()
	want := time.Date(2026, 12, 23, 9, 9, 13, 0, time.UTC)
	for _, tc := range []struct {
		name    string
		minutes int
	}{
		{"utc", 0},
		{"utc+3", 180},
		{"utc+5:30", 330},
		{"utc-5", -300},
	} {
		t.Run(tc.name, func(t *testing.T) {
			clk := &fixedClock{at: want}
			books, err := clock.Open("")
			if err != nil {
				t.Fatal(err)
			}
			addr, plat, _, srv := newRigAt(t, clk.now, books)
			c, _ := connectTestRecorder(t, addr)
			sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":`+itoa(tc.minutes)+`}}},"SESSION":"s1"}`)
			eventually(t, "the declared zone", func() bool {
				off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
				return ok && off == time.Duration(tc.minutes)*time.Minute
			})
			local := want.Add(time.Duration(tc.minutes) * time.Minute).Format("20060102150405")
			sendJSON(t, c, syntheticIOPositionFrame(local, 1))
			got := waitPositions(t, plat, 1)
			if !got[0].OccurredAt.Equal(want) {
				t.Fatalf("time %s, want %s", got[0].OccurredAt, want)
			}
		})
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}

func TestN9MDeclaredZoneSurvivesAGatewayRestart(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "clocks.json")
	clk := &fixedClock{at: time.Date(2026, 12, 23, 9, 9, 13, 0, time.UTC)}
	books, err := clock.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	addr, _, _, srv := newRigAt(t, clk.now, books)
	c, _ := connectTestRecorder(t, addr)
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	eventually(t, "the declared zone", func() bool {
		off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
		return ok && off == 3*time.Hour
	})

	again, err := clock.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if off, ok := again.Declared("00D204C553"); !ok || off != 3*time.Hour {
		t.Fatalf("after restart declared %v %v, want 3h", off, ok)
	}
	addr2, plat2, _, _ := newRigAt(t, clk.now, again)
	c2, _ := connectTestRecorder(t, addr2)
	// No CONFIGMODEL answer after the restart: the saved zone still decodes the position.
	sendJSON(t, c2, syntheticIOPositionFrame("20261223120913", 1))
	got := waitPositions(t, plat2, 1)
	if !got[0].OccurredAt.Equal(clk.at) {
		t.Fatalf("after restart time %s, want %s", got[0].OccurredAt, clk.at)
	}
}

func TestN9MLateUploadKeepsItsOwnTime(t *testing.T) {
	t.Parallel()
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 9, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, srv := newRigAt(t, clk.now, books)
	c, _ := connectTestRecorder(t, addr)
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	eventually(t, "the declared zone", func() bool {
		off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
		return ok && off == 3*time.Hour
	})
	// 12:00 local three hours ago is 09:00 UTC; it must not be moved to the receipt time.
	sendJSON(t, c, syntheticIOPositionFrame("20261223120000", 1))
	got := waitPositions(t, plat, 1)
	want := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	if !got[0].OccurredAt.Equal(want) {
		t.Fatalf("late upload at %s, want %s", got[0].OccurredAt, want)
	}
}

func TestN9MDeclaredZoneFollowsADaylightSavingChange(t *testing.T) {
	t.Parallel()
	clk := &fixedClock{at: time.Date(2026, 3, 29, 9, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, srv := newRigAt(t, clk.now, books)
	c, _ := connectTestRecorder(t, addr)
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":60}}},"SESSION":"s1"}`)
	eventually(t, "winter zone", func() bool {
		off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
		return ok && off == time.Hour
	})
	sendJSON(t, c, syntheticIOPositionFrame("20260329100000", 1))
	got := waitPositions(t, plat, 1)
	if !got[0].OccurredAt.Equal(clk.at) {
		t.Fatalf("winter time %s, want %s", got[0].OccurredAt, clk.at)
	}

	// Summer time: the recorder declares UTC+2 on its next configuration answer.
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":120}}},"SESSION":"s1"}`)
	eventually(t, "summer zone", func() bool {
		off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
		return ok && off == 2*time.Hour
	})
	clk.set(time.Date(2026, 3, 29, 10, 0, 0, 0, time.UTC))
	sendJSON(t, c, syntheticIOPositionFrame("20260329120000", 1))
	got = waitPositions(t, plat, 2)
	if !got[1].OccurredAt.Equal(clk.at) {
		t.Fatalf("summer time %s, want %s", got[1].OccurredAt, clk.at)
	}
}

func TestN9MWrongClocksDoNotLast(t *testing.T) {
	t.Parallel()
	clk := &fixedClock{at: time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	c, _ := connectTestRecorder(t, addr)

	// First message after a boot is one hour ahead; the clock settles to UTC+3 next.
	sendJSON(t, c, syntheticIOPositionFrame("20261223100000", 1))
	got := waitPositions(t, plat, 1)
	if !got[0].OccurredAt.Equal(clk.at) {
		t.Fatalf("first boot message %s, want receipt %s", got[0].OccurredAt, clk.at)
	}
	clk.set(clk.at.Add(10 * time.Second))
	sendJSON(t, c, syntheticIOPositionFrame("20261223120010", 0))
	waitPositions(t, plat, 2)
	clk.set(clk.at.Add(30 * time.Second))
	sendJSON(t, c, syntheticIOPositionFrame("20261223120040", 0))
	waitPositions(t, plat, 3)
	clk.set(clk.at.Add(30 * time.Second))
	sendJSON(t, c, syntheticIOPositionFrame("20261223120110", 0))
	waitPositions(t, plat, 4)
	if off, ok := books.Offset("00D204C553"); !ok || off != 3*time.Hour {
		t.Fatalf("after a one-hour boot clock settled at %v %v, want 3h", off, ok)
	}

	// Another recorder's clock is eleven hours behind for three messages, then gets set.
	wrong := &fixedClock{at: time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)}
	books2, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr2, plat2, _, srv2 := newRigAt(t, wrong.now, books2)
	c2, _ := connectTestRecorder(t, addr2)
	for i := range 3 {
		if i > 0 {
			wrong.set(wrong.at.Add(30 * time.Second))
		}
		local := wrong.at.Add(-11 * time.Hour).Format("20060102150405")
		sendJSON(t, c2, syntheticIOPositionFrame(local, i%2))
		got := waitPositions(t, plat2, i+1)
		if !got[i].OccurredAt.Equal(wrong.at) {
			t.Fatalf("wrong-clock message %d at %s, want receipt %s", i, got[i].OccurredAt, wrong.at)
		}
	}
	if off, ok := books2.Offset("00D204C553"); !ok || off != -11*time.Hour {
		// Three agreeing readings temporarily teach it, but a declared zone and a restart do not.
		t.Fatalf("temporary learned offset %v %v", off, ok)
	}
	wrong.set(time.Date(2026, 12, 23, 9, 1, 40, 0, time.UTC))
	for i := range 3 {
		if i > 0 {
			wrong.set(wrong.at.Add(30 * time.Second))
		}
		local := wrong.at.Add(3 * time.Hour).Format("20060102150405")
		sendJSON(t, c2, syntheticIOPositionFrame(local, i%2))
		got := waitPositions(t, plat2, 4+i)
		if !got[3+i].OccurredAt.Equal(wrong.at) {
			t.Fatalf("settled-clock message %d at %s, want %s", i, got[3+i].OccurredAt, wrong.at)
		}
	}
	eventually(t, "the learned offset to follow the settled clock", func() bool {
		off, ok := books2.Offset("00D204C553")
		return ok && off == 3*time.Hour
	})
	sendJSON(t, c2, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	eventually(t, "the declared zone to override any learned one", func() bool {
		off, ok := srv2.opts.Decoder.Clocks.Declared("00D204C553")
		return ok && off == 3*time.Hour
	})
}

func TestN9MDeclaredZoneFollowsClockAheadAndBack(t *testing.T) {
	for _, tc := range []struct {
		name      string
		declared  time.Duration
		summer    time.Duration
		declaredM int
	}{
		{"utc-5", -5 * time.Hour, -4 * time.Hour, -300},
		{"utc+1", time.Hour, 2 * time.Hour, 60},
	} {
		t.Run(tc.name, func(t *testing.T) {
			capture := &logCapture{}
			oldLog := slog.Default()
			slog.SetDefault(slog.New(capture))
			t.Cleanup(func() { slog.SetDefault(oldLog) })
			base := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
			clk := &fixedClock{at: base}
			books, err := clock.Open("")
			if err != nil {
				t.Fatal(err)
			}
			addr, plat, _, srv := newRigAt(t, clk.now, books)
			c, _ := connectTestRecorder(t, addr)
			sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":`+itoa(tc.declaredM)+`}}},"SESSION":"s1"}`)
			eventually(t, "declared zone", func() bool {
				off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
				return ok && off == tc.declared
			})

			at := func(step int) time.Time { return base.Add(time.Duration(step) * 30 * time.Second) }
			// The recorder puts its clock ahead of its declaration; all live messages must be
			// UTC and the first two must not land ahead of receipt while the lead is unproven.
			for i := range 4 {
				clk.set(at(i))
				local := clk.at.Add(tc.summer).Format("20060102150405")
				sendJSON(t, c, syntheticIOPositionFrame(local, i%2))
				got := waitPositions(t, plat, i+1)
				if !got[i].OccurredAt.Equal(clk.at) {
					t.Fatalf("summer message %d at %s, want %s", i, got[i].OccurredAt, clk.at)
				}
			}
			// It falls back to the declared zone; the first two counted messages are still
			// stored early under the old lead, the third removes it, and a later old message
			// then fits the declaration.
			for i := range 4 {
				clk.set(at(10 + i))
				local := clk.at.Add(tc.declared).Format("20060102150405")
				sendJSON(t, c, syntheticIOPositionFrame(local, i%2))
				got := waitPositions(t, plat, 5+i)
				want := clk.at
				if i < 2 {
					// The old lead is still proven for the first two messages back on the declaration.
					want = clk.at.Add(tc.declared - tc.summer)
				}
				if !got[4+i].OccurredAt.Equal(want) {
					t.Fatalf("back-to-declaration message %d at %s, want %s", i, got[4+i].OccurredAt, want)
				}
			}
			clk.set(at(20))
			old := clk.at.Add(-45 * time.Minute)
			sendJSON(t, c, syntheticIOPositionFrame(old.Add(tc.declared).Format("20060102150405"), 0))
			got := waitPositions(t, plat, 9)
			if !got[8].OccurredAt.Equal(old) {
				t.Fatalf("old message after reset at %s, want %s", got[8].OccurredAt, old)
			}
			eventually(t, "the lead and its reset each logged once", func() bool {
				return len(capture.matching("recorder clock ahead of declaration")) == 1 &&
					len(capture.matching("recorder clock follows declaration")) == 1
			})
		})
	}
}

func TestN9MBufferBurstDoesNotTeach(t *testing.T) {
	t.Parallel()
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name     string
		declared bool
	}{
		{"declared", true},
		{"without-declared", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			clk := &fixedClock{at: base}
			books, err := clock.Open("")
			if err != nil {
				t.Fatal(err)
			}
			addr, plat, _, srv := newRigAt(t, clk.now, books)
			c, _ := connectTestRecorder(t, addr)
			if tc.declared {
				sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
				eventually(t, "declared zone", func() bool {
					off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
					return ok && off == 3*time.Hour
				})
			}
			// Three buffered positions recorded 10 s apart, all about 45 minutes late, arrive
			// in one burst at the same receipt moment.
			want := base.Add(-45 * time.Minute)
			for i := range 3 {
				wall := want.Add(time.Duration(i) * 10 * time.Second).Add(3 * time.Hour)
				sendJSON(t, c, syntheticIOPositionFrame(wall.Format("20060102150405"), i%2))
				got := waitPositions(t, plat, i+1)
				if got[i].OccurredAt.After(base.Add(clock.Slack)) {
					t.Fatalf("burst message %d stored more than slack ahead of receipt: %s", i, got[i].OccurredAt)
				}
				if tc.declared && !got[i].OccurredAt.Equal(want.Add(time.Duration(i)*10*time.Second)) {
					t.Fatalf("declared burst message %d at %s, want %s", i, got[i].OccurredAt, want.Add(time.Duration(i)*10*time.Second))
				}
			}
			if off, ok := books.Offset("00D204C553"); ok && !tc.declared {
				t.Fatalf("burst without declaration taught offset %v", off)
			}
		})
	}
}

func TestN9MAlarmCurrentTimeBothFirmwareKinds(t *testing.T) {
	t.Parallel()
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name    string
		minutes int
		local   bool
	}{
		{"utc+3 utc", 180, false},
		{"utc+3 local", 180, true},
		{"utc-5 utc", -300, false},
		{"utc-5 local", -300, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			clk := &fixedClock{at: base}
			books, err := clock.Open("")
			if err != nil {
				t.Fatal(err)
			}
			addr, plat, _, srv := newRigAt(t, clk.now, books)
			c, _ := connectTestRecorder(t, addr)
			sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":`+itoa(tc.minutes)+`}}},"SESSION":"s1"}`)
			eventually(t, "declared zone", func() bool {
				off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
				return ok && off == time.Duration(tc.minutes)*time.Minute
			})
			current := base
			if tc.local {
				wall := base.Add(time.Duration(tc.minutes) * time.Minute)
				current = time.Date(wall.Year(), wall.Month(), wall.Day(), wall.Hour(), wall.Minute(), wall.Second(), 0, time.UTC)
			}
			sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", current.Unix(), "", ""))
			got := waitPositions(t, plat, 1)
			want := base.Add(101 * time.Millisecond)
			if !got[0].OccurredAt.Equal(want) {
				t.Fatalf("CURRENTTIME position at %s, want %s", got[0].OccurredAt, want)
			}
		})
	}
}

// Alarms alone never feed the clock book, even when their P.T is UTC on a recorder declaring
// UTC+3; a no-fix position and a backlog afterwards still keep their right times.
func TestN9MAlarmsOnlyDoNotTeachTheClock(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	clk := &fixedClock{at: base}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, srv := newRigAt(t, clk.now, books)
	c, _ := connectTestRecorder(t, addr)
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	eventually(t, "the declared zone", func() bool {
		off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
		return ok && off == 3*time.Hour
	})
	for i := range 6 {
		clk.set(base.Add(time.Duration(i) * 20 * time.Second))
		at := clk.at.Format("20060102150405")
		p := fmt.Sprintf(`{"C":0,"H":0,"J":"151.209290","S":0,"T":%q,"V":0,"W":"-33.868820"}`, at)
		uuid := fmt.Sprintf("ef2a1c9e-7b6d-4e5f-8a9b-%012d", i)
		sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, uuid, clk.at.Unix(), p, ""))
		got := waitPositions(t, plat, i+1)
		want := clk.at.Add(101 * time.Millisecond)
		if !got[i].OccurredAt.Equal(want) {
			t.Fatalf("alarm %d at %s, want %s", i, got[i].OccurredAt, want)
		}
	}
	if off, ok := books.Offset("00D204C553"); !ok || off != 3*time.Hour {
		t.Fatalf("alarms alone changed the offset to %v %v, want 3h", off, ok)
	}
	// A no-fix position and a backlog still keep their right times.
	clk.set(base.Add(120 * time.Second))
	noFix := clk.at.Add(3 * time.Hour).Format("20060102150405")
	sendJSON(t, c, `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":1},"P":{"C":0,"H":0,"J":"151.209290","S":0,"T":"`+noFix+`","V":1,"W":"-33.868820"}},"SESSION":"s1"}`)
	got := waitPositions(t, plat, 7)
	if want := clk.at; !got[6].OccurredAt.Equal(want) {
		t.Fatalf("no-fix position at %s, want %s", got[6].OccurredAt, want)
	}
	backlogAt := clk.at.Add(-30 * time.Minute)
	backlog := backlogAt.Add(3 * time.Hour).Format("20060102150405")
	sendJSON(t, c, syntheticIOPositionFrame(backlog, 0))
	got = waitPositions(t, plat, 8)
	if !got[7].OccurredAt.Equal(backlogAt) {
		t.Fatalf("backlog position at %s, want %s", got[7].OccurredAt, backlogAt)
	}
}

// Ordinary positions every five minutes with alarms every twenty seconds must not let the
// alarms move the declared zone; the positions still keep their times afterwards.
func TestN9MSparsePositionsAndAlarmsDoNotTeachTheClock(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	clk := &fixedClock{at: base}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, srv := newRigAt(t, clk.now, books)
	c, _ := connectTestRecorder(t, addr)
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	eventually(t, "the declared zone", func() bool {
		off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
		return ok && off == 3*time.Hour
	})
	sendJSON(t, c, syntheticIOPositionFrame(clk.at.Add(3*time.Hour).Format("20060102150405"), 1))
	waitPositions(t, plat, 1)
	for i := range 15 {
		clk.set(base.Add(time.Duration(i+1) * 20 * time.Second))
		at := clk.at.Format("20060102150405")
		p := fmt.Sprintf(`{"C":0,"H":0,"J":"151.209290","S":0,"T":%q,"V":0,"W":"-33.868820"}`, at)
		uuid := fmt.Sprintf("ff2a1c9e-7b6d-4e5f-8a9b-%012d", i)
		sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, uuid, clk.at.Unix(), p, ""))
		got := waitPositions(t, plat, i+2)
		want := clk.at.Add(101 * time.Millisecond)
		if !got[i+1].OccurredAt.Equal(want) {
			t.Fatalf("alarm %d at %s, want %s", i, got[i+1].OccurredAt, want)
		}
	}
	clk.set(base.Add(5 * time.Minute))
	sendJSON(t, c, syntheticIOPositionFrame(clk.at.Add(3*time.Hour).Format("20060102150405"), 0))
	got := waitPositions(t, plat, 17)
	if want := clk.at; !got[16].OccurredAt.Equal(want) {
		t.Fatalf("five-minute position at %s, want %s", got[16].OccurredAt, want)
	}
	if off, ok := books.Offset("00D204C553"); !ok || off != 3*time.Hour {
		t.Fatalf("sparse positions with alarms changed the offset to %v %v, want 3h", off, ok)
	}
	// A no-fix position and a backlog after the sequence still keep their right times.
	clk.set(base.Add(5*time.Minute + 10*time.Second))
	noFix := clk.at.Add(3 * time.Hour).Format("20060102150405")
	sendJSON(t, c, `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":1},"P":{"C":0,"H":0,"J":"151.209290","S":0,"T":"`+noFix+`","V":1,"W":"-33.868820"}},"SESSION":"s1"}`)
	got = waitPositions(t, plat, 18)
	if want := clk.at; !got[17].OccurredAt.Equal(want) {
		t.Fatalf("no-fix position at %s, want %s", got[17].OccurredAt, want)
	}
	backlogAt := clk.at.Add(-30 * time.Minute)
	backlog := backlogAt.Add(3 * time.Hour).Format("20060102150405")
	sendJSON(t, c, syntheticIOPositionFrame(backlog, 0))
	got = waitPositions(t, plat, 19)
	if !got[18].OccurredAt.Equal(backlogAt) {
		t.Fatalf("backlog position at %s, want %s", got[18].OccurredAt, backlogAt)
	}
}

func TestN9MCardClockStaysOnDeclaredZoneWhenLeadIsKnown(t *testing.T) {
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	books.Declare("cam", -5*time.Hour)
	recv := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
	for i := range 3 {
		at := recv.Add(time.Duration(i) * 30 * time.Second)
		books.Resolve("cam", at.Add(-4*time.Hour), at)
	}
	off, _ := books.Offset("cam")
	declared, _ := books.Declared("cam")
	if lead := off - declared; lead != time.Hour {
		t.Fatalf("ahead lead %v, want 1h", lead)
	}
	ln := &link{ident: "cam", clocks: books}
	if off, ok := ln.recorderClock(); !ok || off != -300 {
		t.Fatalf("card clock %d %v, want declared -300", off, ok)
	}
}

func TestN9MLateMessagesKeepOwnTimeWithKnownOffset(t *testing.T) {
	t.Parallel()
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	delays := []time.Duration{180 * time.Minute, 60 * time.Minute, 45 * time.Minute, 30 * time.Minute, 15 * time.Minute, 7 * time.Minute}
	for _, mode := range []string{"declared", "lead", "learned"} {
		t.Run(mode, func(t *testing.T) {
			clk := &fixedClock{at: base.Add(-time.Hour)}
			books, err := clock.Open("")
			if err != nil {
				t.Fatal(err)
			}
			addr, plat, _, srv := newRigAt(t, clk.now, books)
			c, _ := connectTestRecorder(t, addr)
			offset := time.Duration(0)
			switch mode {
			case "declared":
				sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":0}}},"SESSION":"s1"}`)
				eventually(t, "declared zone", func() bool {
					off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
					return ok && off == 0
				})
			case "lead":
				offset = time.Hour
				sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":0}}},"SESSION":"s1"}`)
				eventually(t, "declared zone", func() bool {
					off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
					return ok && off == 0
				})
			case "learned":
				offset = 3 * time.Hour
			}
			if mode != "declared" {
				for i := range 3 {
					clk.set(base.Add(-time.Hour).Add(time.Duration(i) * 30 * time.Second))
					wall := clk.at.Add(offset).Format("20060102150405")
					sendJSON(t, c, syntheticIOPositionFrame(wall, i%2))
					waitPositions(t, plat, i+1)
				}
				eventually(t, "known offset", func() bool {
					off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
					if mode == "lead" {
						return ok && off == offset
					}
					return ok && off == offset
				})
			}
			clk.set(base)
			before := len(plat.positions())
			for i, delay := range delays {
				wall := base.Add(-delay).Add(offset).Format("20060102150405")
				sendJSON(t, c, syntheticIOPositionFrame(wall, i%2))
				got := waitPositions(t, plat, before+i+1)
				want := base.Add(-delay)
				// The setup position at base-1h holds this whole second with another payload.
				if mode != "declared" && delay == time.Hour {
					want = want.Add(time.Millisecond)
				}
				if !got[before+i].OccurredAt.Equal(want) {
					t.Fatalf("late %v stored at %s, want %s", delay, got[before+i].OccurredAt, want)
				}
			}
		})
	}
}

func TestN9MBacklogBurstKeepsEveryTime(t *testing.T) {
	t.Parallel()
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name      string
		declaredM int
		offset    time.Duration
	}{
		{"declared-lead", 0, time.Hour},
		{"learned", -1, 3 * time.Hour},
	} {
		for _, newLink := range []bool{false, true} {
			name := tc.name + "/same-link"
			if newLink {
				name += "-new"
			}
			t.Run(name, func(t *testing.T) {
				clk := &fixedClock{at: base.Add(-time.Hour)}
				books, err := clock.Open("")
				if err != nil {
					t.Fatal(err)
				}
				addr, plat, _, srv := newRigAt(t, clk.now, books)
				c, _ := connectTestRecorder(t, addr)
				if tc.declaredM >= 0 {
					sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":`+itoa(tc.declaredM)+`}}},"SESSION":"s1"}`)
					eventually(t, "declared zone", func() bool {
						off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
						return ok && off == time.Duration(tc.declaredM)*time.Minute
					})
				}
				for i := range 3 {
					clk.set(base.Add(-time.Hour).Add(time.Duration(i) * 30 * time.Second))
					wall := clk.at.Add(tc.offset).Format("20060102150405")
					sendJSON(t, c, syntheticIOPositionFrame(wall, i%2))
					waitPositions(t, plat, i+1)
				}
				eventually(t, "known offset", func() bool {
					off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
					return ok && off == tc.offset
				})
				if newLink {
					_ = c.Close()
					c, _ = connectTestRecorder(t, addr)
				}
				clk.set(base)
				before := len(plat.positions())
				start := base.Add(-40 * time.Minute)
				for i := range 240 {
					wall := start.Add(time.Duration(i) * 10 * time.Second).Add(tc.offset).Format("20060102150405")
					sendJSON(t, c, syntheticIOPositionFrame(wall, i%2))
				}
				got := waitPositions(t, plat, before+240)
				sort.SliceStable(got, func(i, j int) bool { return got[i].OccurredAt.Before(got[j].OccurredAt) })
				for i := range 240 {
					want := start.Add(time.Duration(i) * 10 * time.Second)
					if !got[len(got)-240+i].OccurredAt.Equal(want) {
						t.Fatalf("backlog message %d at %s, want %s", i, got[len(got)-240+i].OccurredAt, want)
					}
				}
			})
		}
	}
}

func TestN9MLateAlarmWithLocalCurrentTimeKeepsOwnTime(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	clk := &fixedClock{at: base}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, srv := newRigAt(t, clk.now, books)
	c, _ := connectTestRecorder(t, addr)
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	eventually(t, "declared zone", func() bool {
		off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
		return ok && off == 3*time.Hour
	})
	event := base.Add(-45 * time.Minute)
	localWall := event.Add(3 * time.Hour)
	// CURRENTTIME as the recorder's local wall clock written as epoch seconds.
	current := time.Date(localWall.Year(), localWall.Month(), localWall.Day(), localWall.Hour(), localWall.Minute(), localWall.Second(), 0, time.UTC)
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", current.Unix(), "", ""))
	got := waitPositions(t, plat, 1)
	want := event.Add(101 * time.Millisecond)
	if !got[0].OccurredAt.Equal(want) {
		t.Fatalf("late local CURRENTTIME alarm at %s, want %s", got[0].OccurredAt, want)
	}
}

func TestN9MRepeatedOldPTDoesNotTeach(t *testing.T) {
	t.Parallel()
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for _, spacing := range []time.Duration{10 * time.Second, time.Second} {
		t.Run(spacing.String(), func(t *testing.T) {
			clk := &fixedClock{at: base}
			books, err := clock.Open("")
			if err != nil {
				t.Fatal(err)
			}
			addr, plat, _, srv := newRigAt(t, clk.now, books)
			c, _ := connectTestRecorder(t, addr)
			oldWall := base.Add(3 * time.Hour)
			for i := range 3 {
				clk.set(base.Add(time.Duration(i) * 30 * time.Second))
				wall := clk.at.Add(3 * time.Hour).Format("20060102150405")
				sendJSON(t, c, syntheticIOPositionFrame(wall, i%2))
				waitPositions(t, plat, i+1)
			}
			eventually(t, "learned UTC+3", func() bool {
				off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
				return ok && off == 3*time.Hour
			})
			clk.set(base.Add(29 * time.Minute))
			for i := range 5 {
				sendJSON(t, c, syntheticIOPositionFrame(oldWall.Format("20060102150405"), 0))
				got := waitPositions(t, plat, 4+i)
				if !got[3+i].OccurredAt.Equal(base) {
					t.Fatalf("repeat %d stored at %s, want %s", i, got[3+i].OccurredAt, base)
				}
				clk.set(clk.at.Add(spacing))
			}
			if off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553"); !ok || off != 3*time.Hour {
				t.Fatalf("repeated old P.T taught %v %v, want 3h", off, ok)
			}
		})
	}
}

func TestN9MDeclaredClockBehindLogsOnceAndReturns(t *testing.T) {
	capture := &logCapture{}
	oldLog := slog.Default()
	slog.SetDefault(slog.New(capture))
	t.Cleanup(func() { slog.SetDefault(oldLog) })
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	clk := &fixedClock{at: base}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, srv := newRigAt(t, clk.now, books)
	c, _ := connectTestRecorder(t, addr)
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":480}}},"SESSION":"s1"}`)
	eventually(t, "declared UTC+8", func() bool {
		off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553")
		return ok && off == 8*time.Hour
	})
	at := func(step int) time.Time { return base.Add(time.Duration(step) * 30 * time.Second) }
	// The recorder runs five hours behind its declaration.
	for i := range 4 {
		clk.set(at(i))
		wall := clk.at.Add(3 * time.Hour).Format("20060102150405")
		sendJSON(t, c, syntheticIOPositionFrame(wall, i%2))
		got := waitPositions(t, plat, i+1)
		if i >= 2 && !got[i].OccurredAt.Equal(clk.at) {
			t.Fatalf("behind message %d at %s, want %s", i, got[i].OccurredAt, clk.at)
		}
	}
	if off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553"); !ok || off != 3*time.Hour {
		t.Fatalf("offset after behind clock %v %v, want UTC+3", off, ok)
	}
	// It returns to the declared zone.
	for i := range 4 {
		clk.set(at(10 + i))
		wall := clk.at.Add(8 * time.Hour).Format("20060102150405")
		sendJSON(t, c, syntheticIOPositionFrame(wall, i%2))
		got := waitPositions(t, plat, 5+i)
		if !got[4+i].OccurredAt.Equal(clk.at) {
			t.Fatalf("returned message %d at %s, want %s", i, got[4+i].OccurredAt, clk.at)
		}
	}
	if off, ok := srv.opts.Decoder.Clocks.Offset("00D204C553"); !ok || off != 8*time.Hour {
		t.Fatalf("offset after return %v %v, want UTC+8", off, ok)
	}
	eventually(t, "the leave and return logged once each", func() bool {
		return len(capture.matching("recorder clock behind declaration")) == 1 &&
			len(capture.matching("recorder clock follows declaration")) == 1
	})
}
