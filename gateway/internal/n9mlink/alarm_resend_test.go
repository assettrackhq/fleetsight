package n9mlink

import (
	"fmt"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/clock"
)

func n9mLinkAlarmOffset(cmdType, cmdNo int) time.Duration {
	if cmdType == 0 {
		return time.Duration(cmdNo%450+550) * time.Millisecond
	}
	return time.Duration(cmdNo%450+100) * time.Millisecond
}

func TestN9MAlarmResendThroughLinkKeepsFirstTime(t *testing.T) {
	t.Parallel()
	base := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	lead := 5 * time.Minute
	for _, tc := range []struct {
		name    string
		cmdType int
		cmdNo   int
		uuid    string
	}{
		{"start", 1, 7, "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"},
		{"end", 0, 8, "4f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			clk := &fixedClock{at: base}
			books, err := clock.Open("")
			if err != nil {
				t.Fatal(err)
			}
			addr, plat, _, _ := newRigAt(t, clk.now, books)
			conn, _ := connectTestRecorder(t, addr)

			current := wallUTC(base.Add(lead))
			p := fmt.Sprintf(`{"C":0,"H":0,"J":"151.209290","S":0,"T":%q,"V":0,"W":"-33.868820"}`,
				current.Format("20060102150405"))
			frame := syntheticAlarmFrame(0, tc.cmdType, tc.cmdNo, tc.uuid, current.Unix(), p, "")
			want := base.Add(n9mLinkAlarmOffset(tc.cmdType, tc.cmdNo))

			positions := func() []time.Time {
				var out []time.Time
				for _, pos := range plat.positions() {
					if pos.Params["event.uuid"] == tc.uuid {
						out = append(out, pos.OccurredAt)
					}
				}
				return out
			}
			check := func(when string, n int) {
				t.Helper()
				eventually(t, "the resent alarm position "+when, func() bool {
					return len(positions()) >= n
				})
				seen := map[time.Time]bool{}
				for _, at := range positions() {
					seen[at] = true
				}
				if len(seen) != 1 {
					t.Fatalf("%s: distinct position times %v, want only %s", when, seen, want)
				}
				if !positions()[0].Equal(want) {
					t.Fatalf("%s: position at %s, want %s", when, positions()[0], want)
				}
			}

			sendJSON(t, conn, frame)
			check("first", 1)

			clk.set(base.Add(30 * time.Second))
			sendJSON(t, conn, frame)
			check("30s later", 2)

			clk.set(base.Add(10 * time.Minute))
			sendJSON(t, conn, frame)
			check("10m later", 3)

			_ = conn.Close()
			conn, _ = connectTestRecorder(t, addr)
			clk.set(base.Add(15 * time.Minute))
			sendJSON(t, conn, frame)
			check("after reconnect", 4)
		})
	}
}
