package decode

import (
	"fmt"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/contract"
)

const n9mTestIdent = "00D2000001"

func n9mAlarmAt(t *testing.T, d *Decoder, loc *time.Location, cmdType, cmdNo int, current time.Time, p string) *n9m.Alarm {
	t.Helper()
	pPart := ""
	if p != "" {
		pPart = `,"P":` + p
	}
	raw := fmt.Sprintf(`{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Truck GPS Alarm","SER":"GPS_ALARM","ALARMTYPE":105,"CMDNO":%d,"CMDTYPE":%d,"CURRENTTIME":%d,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"%s},"SESSION":"s1"}`,
		cmdNo, cmdType, current.Unix(), pPart)
	m, err := n9m.Parse([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	a, err := m.Alarm(loc)
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func n9mTestPosition(wall string, valid bool) string {
	v := 1
	if valid {
		v = 0
	}
	return fmt.Sprintf(`{"C":0,"H":120,"J":"151.209290","S":5500,"T":%q,"V":%d,"W":"-33.868820"}`, wall, v)
}

func n9mTestBooks(t *testing.T, ident string, offset time.Duration) *clock.Book {
	t.Helper()
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	if ident != "" {
		books.Declare(ident, offset)
	}
	return books
}

func n9mTestWall(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), 0, time.UTC)
}

func n9mTestPositionOffset(cmdType, cmdNo int) time.Duration {
	if cmdType == 0 {
		return time.Duration(cmdNo%450+550) * time.Millisecond
	}
	return time.Duration(cmdNo%450+100) * time.Millisecond
}

// A recorder that declares UTC+3 but writes both alarm fields on UTC (as production does):
// start and end, with and without a fix, live and uploaded five hours late.
func TestN9MAlarmTimeSameClockUTC3LiveAndLate(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	pBase := time.Date(2026, 12, 23, 9, 16, 50, 0, time.UTC)
	for _, tc := range []struct {
		name string
		now  time.Time
	}{
		{"live", base},
		{"five hours late", base.Add(5 * time.Hour)},
	} {
		for _, valid := range []bool{true, false} {
			for _, cmdType := range []int{1, 0} {
				name := fmt.Sprintf("%s/valid=%v/cmdtype=%d", tc.name, valid, cmdType)
				t.Run(name, func(t *testing.T) {
					const cmdNo = 1
					books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
					d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return tc.now }}
					a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), cmdType, cmdNo, base,
						n9mTestPosition(pBase.Format("20060102150405"), valid))
					pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
					wantPos := pBase.Add(n9mTestPositionOffset(cmdType, cmdNo))
					if !pos.OccurredAt.Equal(wantPos) {
						t.Fatalf("position time %s, want %s", pos.OccurredAt, wantPos)
					}
					if pos.Params["position.valid"] != valid {
						t.Fatalf("position.valid = %v, want %v", pos.Params["position.valid"], valid)
					}
					e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
					if cmdType == 1 {
						if !ok {
							t.Fatal("alarm start was not read")
						}
						if !e.OccurredAt.Equal(pBase) {
							t.Fatalf("event time %s, want %s", e.OccurredAt, pBase)
						}
					} else if ok {
						t.Fatal("alarm end became an event")
					}
				})
			}
		}
	}
}

// A recorder whose P.T is local while CURRENTTIME is UTC keeps the reading it had.
func TestN9MAlarmTimeLocalPWithUTCCurrentTime(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	event := time.Date(2026, 12, 23, 9, 16, 50, 0, time.UTC)
	for _, tc := range []struct {
		name   string
		offset time.Duration
	}{
		{"utc+3", 3 * time.Hour},
		{"utc-5", -5 * time.Hour},
		{"utc+5:30", 5*time.Hour + 30*time.Minute},
	} {
		t.Run(tc.name, func(t *testing.T) {
			books := n9mTestBooks(t, n9mTestIdent, tc.offset)
			d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
			pWall := event.Add(tc.offset).Format("20060102150405")
			a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, base, n9mTestPosition(pWall, true))
			pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
			want := event.Add(n9mTestPositionOffset(1, 1))
			if !pos.OccurredAt.Equal(want) {
				t.Fatalf("position time %s, want %s", pos.OccurredAt, want)
			}
			e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
			if !ok || !e.OccurredAt.Equal(event) {
				t.Fatalf("event time %s %v, want %s", e.OccurredAt, ok, event)
			}
		})
	}
}

// Both fields written on the recorder's local clock.
func TestN9MAlarmTimeBothLocal(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	event := time.Date(2026, 12, 23, 9, 16, 50, 0, time.UTC)
	for _, tc := range []struct {
		name   string
		offset time.Duration
	}{
		{"utc+3", 3 * time.Hour},
		{"utc-5", -5 * time.Hour},
		{"utc+5:30", 5*time.Hour + 30*time.Minute},
	} {
		t.Run(tc.name, func(t *testing.T) {
			books := n9mTestBooks(t, n9mTestIdent, tc.offset)
			d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
			currentWall := n9mTestWall(base.Add(tc.offset))
			pWall := event.Add(tc.offset).Format("20060102150405")
			a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, currentWall, n9mTestPosition(pWall, true))
			pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
			want := event.Add(n9mTestPositionOffset(1, 1))
			if !pos.OccurredAt.Equal(want) {
				t.Fatalf("position time %s, want %s", pos.OccurredAt, want)
			}
			e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
			if !ok || !e.OccurredAt.Equal(event) {
				t.Fatalf("event time %s %v, want %s", e.OccurredAt, ok, event)
			}
		})
	}
}

// Alarm without P uses CURRENTTIME, read as UTC or as the recorder's zone.
func TestN9MAlarmTimeWithoutPosition(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	for _, tc := range []struct {
		name    string
		current time.Time
	}{
		{"currenttime utc", base},
		{"currenttime local", n9mTestWall(base.Add(3 * time.Hour))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
			d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
			a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, tc.current, "")
			pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
			want := base.Add(n9mTestPositionOffset(1, 1))
			if !pos.OccurredAt.Equal(want) {
				t.Fatalf("position time %s, want %s", pos.OccurredAt, want)
			}
			e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
			if !ok || !e.OccurredAt.Equal(base) {
				t.Fatalf("event time %s %v, want %s", e.OccurredAt, ok, base)
			}
		})
	}
}

// A declared western or half-hour zone does not shift an alarm whose fields agree on UTC,
// and converts P.T local when it is local beside a UTC CURRENTTIME.
func TestN9MAlarmTimeZones(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	event := time.Date(2026, 12, 23, 9, 16, 50, 0, time.UTC)
	for _, tc := range []struct {
		name   string
		offset time.Duration
	}{
		{"utc", 0},
		{"utc-5", -5 * time.Hour},
		{"utc+5:30", 5*time.Hour + 30*time.Minute},
	} {
		for _, localP := range []bool{false, true} {
			name := fmt.Sprintf("%s/localP=%v", tc.name, localP)
			t.Run(name, func(t *testing.T) {
				books := n9mTestBooks(t, n9mTestIdent, tc.offset)
				d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
				pWall := event.Format("20060102150405")
				if localP {
					pWall = event.Add(tc.offset).Format("20060102150405")
				}
				a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, base, n9mTestPosition(pWall, true))
				pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
				want := event.Add(n9mTestPositionOffset(1, 1))
				if !pos.OccurredAt.Equal(want) {
					t.Fatalf("position time %s, want %s", pos.OccurredAt, want)
				}
				e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
				if !ok || !e.OccurredAt.Equal(event) {
					t.Fatalf("event time %s %v, want %s", e.OccurredAt, ok, event)
				}
			})
		}
	}
}

// With no zone known, agreeing fields are still read on their shared clock and no zone is
// learned; a local-looking P.T cannot be converted, so CURRENTTIME is kept.
func TestN9MAlarmTimeUnknownZone(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	event := time.Date(2026, 12, 23, 9, 16, 50, 0, time.UTC)
	t.Run("same clock", func(t *testing.T) {
		books := n9mTestBooks(t, "", 0)
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
		a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, base,
			n9mTestPosition(event.Format("20060102150405"), true))
		pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
		want := event.Add(n9mTestPositionOffset(1, 1))
		if !pos.OccurredAt.Equal(want) {
			t.Fatalf("position time %s, want %s", pos.OccurredAt, want)
		}
		if off, ok := books.Offset(n9mTestIdent); ok {
			t.Fatalf("an alarm taught offset %v", off)
		}
	})
	t.Run("local P falls back", func(t *testing.T) {
		books := n9mTestBooks(t, "", 0)
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
		a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, base,
			n9mTestPosition(event.Add(3*time.Hour).Format("20060102150405"), true))
		pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
		want := base.Add(n9mTestPositionOffset(1, 1))
		if !pos.OccurredAt.Equal(want) {
			t.Fatalf("position time %s, want %s", pos.OccurredAt, want)
		}
	})
}

// When P.T and CURRENTTIME cannot agree, P may be an old fix, so CURRENTTIME is used; no
// alarm time is stored more than Slack ahead of receipt.
func TestN9MAlarmTimeDisagreeingPAndFutureClamp(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	t.Run("old fix uses CURRENTTIME", func(t *testing.T) {
		books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
		old := time.Date(2026, 12, 23, 7, 0, 0, 0, time.UTC).Format("20060102150405")
		a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, base, n9mTestPosition(old, true))
		pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
		want := base.Add(n9mTestPositionOffset(1, 1))
		if !pos.OccurredAt.Equal(want) {
			t.Fatalf("position time %s, want %s", pos.OccurredAt, want)
		}
		e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
		if !ok || !e.OccurredAt.Equal(base) {
			t.Fatalf("event time %s %v, want %s", e.OccurredAt, ok, base)
		}
	})
	t.Run("never more than slack ahead", func(t *testing.T) {
		books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
		current := base.Add(time.Minute + 59*time.Second)
		pWall := current.Add(time.Minute + 56*time.Second).Format("20060102150405")
		a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, current, n9mTestPosition(pWall, true))
		limit := base.Add(clock.Slack)
		pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
		if pos.OccurredAt.After(limit) {
			t.Fatalf("position time %s is more than slack ahead of receipt %s", pos.OccurredAt, base)
		}
		e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
		if !ok || e.OccurredAt.After(limit) {
			t.Fatalf("event time %s %v is more than slack ahead of receipt %s", e.OccurredAt, ok, base)
		}
	})
}

// P.T has no zone, so its wall clock is recovered in the location it was parsed with even
// when the clock book changes before the alarm is decoded.
func TestN9MAlarmTimeUsesTheLocationPWasParsedWith(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	event := time.Date(2026, 12, 23, 9, 16, 50, 0, time.UTC)
	books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
	d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
	a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, base,
		n9mTestPosition(event.Add(3*time.Hour).Format("20060102150405"), true))
	books.Declare(n9mTestIdent, time.Hour)
	pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
	want := event.Add(n9mTestPositionOffset(1, 1))
	if !pos.OccurredAt.Equal(want) {
		t.Fatalf("position time %s, want %s", pos.OccurredAt, want)
	}
	e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
	if !ok || !e.OccurredAt.Equal(event) {
		t.Fatalf("event time %s %v, want %s", e.OccurredAt, ok, event)
	}
}

// Ordinary positions keep reading P.T in the recorder's declared zone.
func TestN9MOrdinaryPositionsUnchangedByAlarmTime(t *testing.T) {
	want := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
	d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return want }}
	raw := `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":1},"P":{"C":0,"H":0,"J":"151.209290","S":0,"T":"20261223121645","V":1,"W":"-33.868820"}}}`
	m, err := n9m.Parse([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	st, err := m.IOStatus(d.LocOf(n9mTestIdent))
	if err != nil {
		t.Fatal(err)
	}
	pos, _ := d.N9MPosition(n9mTestIdent, st.Position, st.Ignition)
	if !pos.OccurredAt.Equal(want) {
		t.Fatalf("ordinary position time %s, want %s", pos.OccurredAt, want)
	}
	bp := &n9m.BinaryPosition{Time: want, Latitude: 1, Longitude: 2}
	bpos, _ := d.N9MBinaryPosition(n9mTestIdent, bp)
	if !bpos.OccurredAt.Equal(want) {
		t.Fatalf("ordinary binary position time %s, want %s", bpos.OccurredAt, want)
	}
}

// A UTC reading only a little ahead of receipt is a fast clock, not another zone: both
// fields in UTC in any zone must keep the alarm near receipt.
func TestN9MAlarmTimeFastUTCClockUsesReceipt(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	zones := []struct {
		name   string
		offset time.Duration
		known  bool
	}{
		{"utc-5", -5 * time.Hour, true},
		{"utc", 0, true},
		{"utc+3", 3 * time.Hour, true},
		{"utc+5:30", 5*time.Hour + 30*time.Minute, true},
		{"unknown", 0, false},
	}
	for _, zone := range zones {
		for _, lead := range []time.Duration{5 * time.Minute, 10 * time.Minute, 338 * time.Second} {
			for _, withP := range []bool{true, false} {
				name := fmt.Sprintf("%s/lead=%v/withP=%v", zone.name, lead, withP)
				t.Run(name, func(t *testing.T) {
					ident := n9mTestIdent
					if !zone.known {
						ident = ""
					}
					books := n9mTestBooks(t, ident, zone.offset)
					d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
					current := n9mTestWall(base.Add(lead))
					p := ""
					if withP {
						p = n9mTestPosition(base.Add(lead).Format("20060102150405"), true)
					}
					a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, current, p)
					pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
					want := base.Add(n9mTestPositionOffset(1, 1))
					if !pos.OccurredAt.Equal(want) {
						t.Fatalf("position time %s, want receipt %s", pos.OccurredAt, want)
					}
				})
			}
		}
	}
}

// With a fast clock and a frozen old P.T, each different alarm is stored at its own receipt.
func TestN9MAlarmTimeFrozenPTDoesNotReuseReceiptTime(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	frozen := `{"C":0,"H":120,"J":"151.209290","S":5500,"T":"20261223090000","V":0,"W":"-33.868820"}`
	books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
	now := base
	d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
	for i := range 4 {
		receipt := base.Add(time.Duration(i) * 20 * time.Minute)
		now = receipt
		current := n9mTestWall(receipt.Add(338 * time.Second))
		uuid := fmt.Sprintf("%08x-7b6d-4e5f-8a9b-0c1d2e3f4a5b", i+1)
		raw := fmt.Sprintf(`{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Truck GPS Alarm","SER":"GPS_ALARM","ALARMTYPE":0,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":%d,"EVTUUID":%q,"P":%s},"SESSION":"s1"}`,
			current.Unix(), uuid, frozen)
		m, err := n9m.Parse([]byte(raw))
		if err != nil {
			t.Fatal(err)
		}
		a, err := m.Alarm(d.LocOf(n9mTestIdent))
		if err != nil {
			t.Fatal(err)
		}
		pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
		want := receipt.Add(n9mTestPositionOffset(1, 1))
		if !pos.OccurredAt.Equal(want) {
			t.Fatalf("alarm %d at %s, want its receipt %s", i, pos.OccurredAt, want)
		}
	}
}

// P.T local beside UTC CURRENTTIME proves CURRENTTIME is UTC, both on a fast clock live
// and uploaded about five hours late on a western recorder.
func TestN9MAlarmTimeLocalPWithUTCCurrentTimeFastAndLate(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	t.Run("utc+3 fast live", func(t *testing.T) {
		books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return base }}
		lead := 5 * time.Minute
		current := n9mTestWall(base.Add(lead))
		pWall := base.Add(lead).Add(3 * time.Hour).Format("20060102150405")
		a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, current, n9mTestPosition(pWall, true))
		pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
		want := base.Add(n9mTestPositionOffset(1, 1))
		if !pos.OccurredAt.Equal(want) {
			t.Fatalf("position time %s, want receipt %s", pos.OccurredAt, want)
		}
	})
	t.Run("utc-5 uploaded five hours late", func(t *testing.T) {
		books := n9mTestBooks(t, n9mTestIdent, -5*time.Hour)
		receipt := base.Add(5 * time.Hour)
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return receipt }}
		pWall := base.Add(-5 * time.Hour).Format("20060102150405")
		a := n9mAlarmAt(t, d, d.LocOf(n9mTestIdent), 1, 1, base, n9mTestPosition(pWall, true))
		pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
		want := base.Add(n9mTestPositionOffset(1, 1))
		if !pos.OccurredAt.Equal(want) {
			t.Fatalf("position time %s, want %s", pos.OccurredAt, want)
		}
	})
}
