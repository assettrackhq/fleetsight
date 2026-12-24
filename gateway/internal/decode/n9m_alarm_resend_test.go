package decode

import (
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/routly/gateway/internal/contract"
)

func n9mResendAlarm(t *testing.T, loc *time.Location, typ, cmdType, cmdNo int, uuid string, current time.Time, p string) *n9m.Alarm {
	t.Helper()
	a := &n9m.Alarm{
		Type: typ, UUID: uuid, CmdNo: cmdNo, CmdType: cmdType,
		Start: cmdType == 1, Time: current.UTC(),
	}
	if p != "" {
		pt, err := time.ParseInLocation("20060102150405", p, loc)
		if err != nil {
			t.Fatal(err)
		}
		a.Position = &n9m.Position{Time: pt}
	}
	return a
}

func n9mFastAlarm(t *testing.T, d *Decoder, ident string, typ, cmdType, cmdNo int, uuid string, receipt time.Time, oldP string) *n9m.Alarm {
	t.Helper()
	current := n9mTestWall(receipt.Add(5 * time.Minute))
	p := ""
	if oldP != "" {
		p = oldP
	} else {
		p = current.Format("20060102150405")
	}
	return n9mResendAlarm(t, d.LocOf(ident), typ, cmdType, cmdNo, uuid, current, p)
}

func TestN9MAlarmResendKeepsFirstTime(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name    string
		cmdType int
		cmdNo   int
		withP   bool
	}{
		{"start with P", 1, 7, true},
		{"start without P", 1, 7, false},
		{"end with P", 0, 8, true},
		{"end without P", 0, 8, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
			now := base
			d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
			lead := 5 * time.Minute
			current := n9mTestWall(base.Add(lead))
			p := ""
			if tc.withP {
				p = current.Format("20060102150405")
			}
			a := n9mResendAlarm(t, d.LocOf(n9mTestIdent), 0, tc.cmdType, tc.cmdNo, "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", current, p)
			want := base.Add(n9mTestPositionOffset(tc.cmdType, tc.cmdNo))
			for _, after := range []time.Duration{0, 30 * time.Second, 10 * time.Minute} {
				now = base.Add(after)
				pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
				if !pos.OccurredAt.Equal(want) {
					t.Fatalf("alarm %s later stored at %s, want %s", after, pos.OccurredAt, want)
				}
			}
		})
	}
}

func TestN9MAlarmEventAndPositionShareFirstTime(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
	var calls atomic.Int64
	d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time {
		return base.Add(time.Duration(calls.Add(1)) * time.Second)
	}}
	current := n9mTestWall(base.Add(24 * time.Hour))
	a := n9mResendAlarm(t, d.LocOf(n9mTestIdent), 105, 1, 7, "4f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", current, "")
	e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
	if !ok {
		t.Fatal("alarm 105 start became no event")
	}
	pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a)
	wantPos := e.OccurredAt.Add(n9mTestPositionOffset(1, 7))
	if !pos.OccurredAt.Equal(wantPos) {
		t.Fatalf("event at %s and position at %s, want %s", e.OccurredAt, pos.OccurredAt, wantPos)
	}
}

func TestN9MAlarmResendLocalClockInZoneKeepsFirstTime(t *testing.T) {
	for _, tc := range []struct {
		name   string
		offset time.Duration
	}{
		{"UTC+3", 3 * time.Hour},
		{"UTC-3", -3 * time.Hour},
	} {
		t.Run(tc.name, func(t *testing.T) {
			base := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
			books := n9mTestBooks(t, n9mTestIdent, tc.offset)
			now := base
			d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
			current := n9mTestWall(base.Add(tc.offset))
			a := n9mResendAlarm(t, d.LocOf(n9mTestIdent), 0, 1, 7, "1f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", current, "")
			want := base.Add(n9mTestPositionOffset(1, 7))
			now = base
			if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a).OccurredAt; !got.Equal(want) {
				t.Fatalf("alarm first stored at %s, want %s", got, want)
			}
			now = base.Add(3 * time.Hour)
			if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a).OccurredAt; !got.Equal(want) {
				t.Fatalf("alarm resent 3h later stored at %s, want %s", got, want)
			}
		})
	}
}

func TestN9MAlarmResendMemoryKeys(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	t.Run("different UUIDs with the same old P.T", func(t *testing.T) {
		books := n9mTestBooks(t, n9mTestIdent, 3*time.Hour)
		now := base
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
		const oldP = "20261223090000"
		a := n9mFastAlarm(t, d, n9mTestIdent, 0, 1, 7, "5f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", base, oldP)
		b := n9mFastAlarm(t, d, n9mTestIdent, 0, 1, 7, "6f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", base.Add(time.Minute), oldP)
		now = base
		firstA := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a).OccurredAt
		now = base.Add(time.Minute)
		firstB := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, b).OccurredAt
		if firstA.Equal(firstB) {
			t.Fatalf("two alarms shared their time %s", firstA)
		}
		now = base.Add(2 * time.Minute)
		if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a).OccurredAt; !got.Equal(firstA) {
			t.Fatalf("first alarm resent at %s, want %s", got, firstA)
		}
		if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, b).OccurredAt; !got.Equal(firstB) {
			t.Fatalf("second alarm resent at %s, want %s", got, firstB)
		}
	})
	t.Run("same UUID on two units", func(t *testing.T) {
		books := n9mTestBooks(t, "", 0)
		now := base
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
		const uuid = "7f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"
		a := n9mFastAlarm(t, d, "UNIT-A", 0, 1, 7, uuid, base, "20261223090000")
		b := n9mFastAlarm(t, d, "UNIT-B", 0, 1, 7, uuid, base.Add(time.Minute), "20261223090000")
		now = base
		firstA := d.N9MAlarmPosition("UNIT-A", contract.Position{}, a).OccurredAt
		now = base.Add(time.Minute)
		firstB := d.N9MAlarmPosition("UNIT-B", contract.Position{}, b).OccurredAt
		if firstA.Equal(firstB) {
			t.Fatalf("two units shared their time %s", firstA)
		}
		now = base.Add(2 * time.Minute)
		if got := d.N9MAlarmPosition("UNIT-A", contract.Position{}, a).OccurredAt; !got.Equal(firstA) {
			t.Fatalf("first unit resent at %s, want %s", got, firstA)
		}
		if got := d.N9MAlarmPosition("UNIT-B", contract.Position{}, b).OccurredAt; !got.Equal(firstB) {
			t.Fatalf("second unit resent at %s, want %s", got, firstB)
		}
	})
	t.Run("start and end of one UUID stay apart", func(t *testing.T) {
		books := n9mTestBooks(t, n9mTestIdent, 0)
		now := base
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
		const uuid = "8f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"
		start := n9mFastAlarm(t, d, n9mTestIdent, 0, 1, 7, uuid, base, "")
		end := n9mFastAlarm(t, d, n9mTestIdent, 0, 0, 8, uuid, base.Add(time.Minute), "")
		now = base
		firstStart := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, start).OccurredAt
		now = base.Add(time.Minute)
		firstEnd := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, end).OccurredAt
		if firstStart.Equal(firstEnd) {
			t.Fatalf("start and end shared their time %s", firstStart)
		}
		now = base.Add(2 * time.Minute)
		if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, start).OccurredAt; !got.Equal(firstStart) {
			t.Fatalf("start resent at %s, want %s", got, firstStart)
		}
		if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, end).OccurredAt; !got.Equal(firstEnd) {
			t.Fatalf("end resent at %s, want %s", got, firstEnd)
		}
	})
}

func TestN9MAlarmEmptyUUIDIsNotRemembered(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	books := n9mTestBooks(t, n9mTestIdent, 0)
	now := base
	d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
	const off = 107 * time.Millisecond

	named := n9mFastAlarm(t, d, n9mTestIdent, 0, 1, 7, "9f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", base, "")
	now = base
	if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, named).OccurredAt; !got.Equal(base.Add(off)) {
		t.Fatalf("named alarm first at %s", got)
	}
	now = base.Add(30 * time.Second)
	if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, named).OccurredAt; !got.Equal(base.Add(off)) {
		t.Fatalf("named alarm resent at %s, want %s", got, base.Add(off))
	}

	empty := n9mFastAlarm(t, d, n9mTestIdent, 0, 1, 7, "", base.Add(2*time.Minute), "")
	now = base.Add(2 * time.Minute)
	first := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, empty).OccurredAt
	if !first.Equal(base.Add(2 * time.Minute).Add(off)) {
		t.Fatalf("empty UUID alarm first at %s", first)
	}
	now = base.Add(2*time.Minute + 30*time.Second)
	second := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, empty).OccurredAt
	if second.Equal(first) {
		t.Fatalf("empty UUID alarm kept %s", first)
	}
	if !second.Equal(base.Add(2*time.Minute + 30*time.Second).Add(off)) {
		t.Fatalf("empty UUID alarm resent at %s", second)
	}
}

func TestN9MAlarmResendMemoryIsBounded(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	const off = 107 * time.Millisecond
	t.Run("UUID flood on one unit keeps another unit", func(t *testing.T) {
		books := n9mTestBooks(t, "", 0)
		now := base
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
		a := n9mFastAlarm(t, d, "UNIT-A", 0, 1, 7, "af2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", base, "")
		now = base
		firstA := d.N9MAlarmPosition("UNIT-A", contract.Position{}, a).OccurredAt
		if !firstA.Equal(base.Add(off)) {
			t.Fatalf("unit A first at %s", firstA)
		}
		now = base.Add(30 * time.Second)
		if got := d.N9MAlarmPosition("UNIT-A", contract.Position{}, a).OccurredAt; !got.Equal(firstA) {
			t.Fatalf("unit A resent at %s, want %s", got, firstA)
		}
		var firstFlood time.Time
		for i := range alarmUnitMemory + 64 {
			at := base.Add(time.Hour + time.Duration(i)*time.Second)
			now = at
			current := n9mTestWall(at.Add(5 * time.Minute))
			b := n9mResendAlarm(t, d.LocOf("UNIT-B"), 0, 1, 7, fmt.Sprintf("bf2a1c9e-7b6d-4e5f-8a9b-%012d", i), current, "")
			got := d.N9MAlarmPosition("UNIT-B", contract.Position{}, b).OccurredAt
			if i == 0 {
				firstFlood = got
			}
		}
		now = base.Add(2 * time.Hour)
		if got := d.N9MAlarmPosition("UNIT-A", contract.Position{}, a).OccurredAt; !got.Equal(firstA) {
			t.Fatalf("unit A after another unit flooded at %s, want %s", got, firstA)
		}
		at := base.Add(time.Hour)
		now = base.Add(2 * time.Hour)
		old := n9mFastAlarm(t, d, "UNIT-B", 0, 1, 7, "bf2a1c9e-7b6d-4e5f-8a9b-000000000000", at, "")
		if got := d.N9MAlarmPosition("UNIT-B", contract.Position{}, old).OccurredAt; got.Equal(firstFlood) {
			t.Fatalf("unit B's oldest flooded UUID was not evicted, kept %s", got)
		}
	})
	t.Run("unit flood keeps the total bounded", func(t *testing.T) {
		books := n9mTestBooks(t, "", 0)
		now := base
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
		a0 := n9mFastAlarm(t, d, "UNIT-0", 0, 1, 7, "cf2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", base, "")
		now = base
		first0 := d.N9MAlarmPosition("UNIT-0", contract.Position{}, a0).OccurredAt
		now = base.Add(30 * time.Second)
		if got := d.N9MAlarmPosition("UNIT-0", contract.Position{}, a0).OccurredAt; !got.Equal(first0) {
			t.Fatalf("unit 0 resent at %s, want %s", got, first0)
		}
		for i := 1; i <= alarmUnits+64; i++ {
			at := base.Add(time.Hour + time.Duration(i)*time.Second)
			now = at
			current := n9mTestWall(at.Add(5 * time.Minute))
			other := n9mResendAlarm(t, d.LocOf(fmt.Sprintf("UNIT-%d", i)), 0, 1, 7, "df2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", current, "")
			_ = d.N9MAlarmPosition(fmt.Sprintf("UNIT-%d", i), contract.Position{}, other)
		}
		now = base.Add(3 * time.Hour)
		if got := d.N9MAlarmPosition("UNIT-0", contract.Position{}, a0).OccurredAt; got.Equal(first0) {
			t.Fatalf("unit 0 kept %s after more units than the bound", got)
		}
	})
}

func TestN9MAlarmResendConcurrent(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	books := n9mTestBooks(t, "", 0)
	var tick atomic.Int64
	d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time {
		return base.Add(time.Duration(tick.Add(1)) * time.Second)
	}}
	const workers = 32
	alarms := make([]*n9m.Alarm, workers)
	for i := range alarms {
		current := n9mTestWall(base.Add(24 * time.Hour))
		alarms[i] = n9mResendAlarm(t, time.UTC, 0, 1, 7, "ef2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", current, "")
	}
	got := make([]time.Time, workers)
	var wg sync.WaitGroup
	for i := range workers {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			got[i] = d.N9MAlarmPosition("UNIT-C", contract.Position{}, alarms[i]).OccurredAt
		}(i)
	}
	wg.Wait()
	for i := 1; i < workers; i++ {
		if !got[i].Equal(got[0]) {
			t.Fatalf("concurrent resend %d got %s, want %s", i, got[i], got[0])
		}
	}
}
