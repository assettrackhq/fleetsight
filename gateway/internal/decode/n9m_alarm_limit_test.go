package decode

import (
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/contract"
)

func TestN9MAlarmResendNearLimitKeepsOnePositionTime(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	target := base.Add(clock.Slack).Add(-500 * time.Millisecond)
	for _, tc := range []struct {
		name    string
		cmdType int
		cmdNo   int
		offset  time.Duration
	}{
		{"start", 1, 449, 549 * time.Millisecond},
		{"end", 0, 449, 999 * time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			books := n9mTestBooks(t, n9mTestIdent, 0)
			now := base
			d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
			a := n9mResendAlarm(t, d.LocOf(n9mTestIdent), 0, tc.cmdType, tc.cmdNo,
				"2f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", target, "")
			want := base.Add(clock.Slack - time.Second).Add(tc.offset)
			now = base
			if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a).OccurredAt; !got.Equal(want) {
				t.Fatalf("first position stored at %s, want %s", got, want)
			}
			now = base.Add(30 * time.Second)
			if got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a).OccurredAt; !got.Equal(want) {
				t.Fatalf("resent position stored at %s, want %s", got, want)
			}
		})
	}
}

func TestN9MAlarmStartAndEndCutAtLimitStayApart(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	target := base.Add(clock.Slack).Add(-500 * time.Millisecond)
	books := n9mTestBooks(t, n9mTestIdent, 0)
	now := base
	d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
	start := n9mResendAlarm(t, d.LocOf(n9mTestIdent), 0, 1, 449,
		"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", target, "")
	end := n9mResendAlarm(t, d.LocOf(n9mTestIdent), 0, 0, 449,
		"4f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", target, "")
	startAt := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, start).OccurredAt
	endAt := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, end).OccurredAt
	limit := base.Add(clock.Slack)
	if startAt.Equal(endAt) {
		t.Fatalf("start and end cut to the same time %s", startAt)
	}
	if !startAt.Before(endAt) {
		t.Fatalf("start at %s, end at %s", startAt, endAt)
	}
	if !endAt.Before(limit) {
		t.Fatalf("end at %s reached the limit %s", endAt, limit)
	}
}

func TestN9MAlarmStoredBeforeReceiptLimit(t *testing.T) {
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	limit := base.Add(clock.Slack)
	for _, tc := range []struct {
		name    string
		current time.Time
	}{
		{"last second", base.Add(clock.Slack - 300*time.Millisecond)},
		{"at limit", base.Add(clock.Slack)},
		{"beyond limit", base.Add(clock.Slack + time.Second)},
		{"zero time", time.Time{}},
	} {
		for _, cmdType := range []int{1, 0} {
			t.Run(tc.name+"/cmdtype"+string(rune('0'+cmdType)), func(t *testing.T) {
				books := n9mTestBooks(t, n9mTestIdent, 0)
				now := base
				d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
				a := n9mResendAlarm(t, d.LocOf(n9mTestIdent), 0, cmdType, 449,
					"5f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", tc.current, "")
				got := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, a).OccurredAt
				if !got.Before(limit) {
					t.Fatalf("position at %s is not before the limit %s", got, limit)
				}
				if tc.current.IsZero() {
					offset := 549 * time.Millisecond
					if cmdType == 0 {
						offset = 999 * time.Millisecond
					}
					if want := base.Add(offset); !got.Equal(want) {
						t.Fatalf("zero-time position at %s, want %s", got, want)
					}
				}
			})
		}
	}
	t.Run("event", func(t *testing.T) {
		books := n9mTestBooks(t, n9mTestIdent, 0)
		now := base
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return now }}
		a := n9mResendAlarm(t, d.LocOf(n9mTestIdent), 105, 1, 7,
			"6f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", base.Add(clock.Slack), "")
		e, ok := d.N9MAlarm(Frame{Ident: n9mTestIdent}, a)
		if !ok {
			t.Fatal("alarm 105 start became no event")
		}
		want := base.Add(clock.Slack - time.Second)
		if !e.OccurredAt.Equal(want) {
			t.Fatalf("event stored at %s, want %s", e.OccurredAt, want)
		}
	})
}
