// Alarms reach the platform as positions carrying standard parameters, on both start and
// end, and the alarm's booleans do not stay on the link for the next ordinary position.
package n9mlink

import (
	"fmt"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/contract"
)

func syntheticAlarmFrame(typ, cmd, cmdno int, uuid string, current int64, p, extra string) string {
	pos := ""
	if p != "" {
		pos = `,"P":` + p
	}
	if extra != "" {
		pos += "," + extra
	}
	return fmt.Sprintf(`{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Synthetic alarm","SER":"TEST","ALARMTYPE":%d,"CMDNO":%d,"CMDTYPE":%d,"CURRENTTIME":%d,"EVTUUID":%q%s},"SESSION":"s1"}`,
		typ, cmdno, cmd, current, uuid, pos)
}

func TestN9MAlarmPositionsCarryParamsAndDoNotStick(t *testing.T) {
	t.Parallel()
	addr, plat, raw := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	// Pending ignition and inputs wait past alarm and resent-alarm positions.
	sendFrame(t, c, sample(t, "telemetry-01.json"))
	sendFrame(t, c, sample(t, "io-status-info.json"))

	const uuid = "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"
	pStart := `{"C":0,"H":0,"J":"151.209290","S":5500,"T":"20250218091650","V":0,"W":"-33.868820"}`
	pEnd := `{"C":0,"H":0,"J":"151.220000","S":0,"T":"20250218092100","V":0,"W":"-33.900000"}`
	startFrame := syntheticAlarmFrame(0, 1, 1, uuid, 1739870205, pStart, "")
	sendJSON(t, c, startFrame)
	sendJSON(t, c, startFrame)
	sendJSON(t, c, syntheticAlarmFrame(0, 0, 1, uuid, 1739870460, pEnd, ""))

	eventually(t, "the alarm start and resent start positions", func() bool {
		n := 0
		for _, p := range plat.positions() {
			if p.Params["video.loss.alarm"] == true && p.Params["event.uuid"] == uuid {
				_, din := p.Params["din.1"]
				_, ignition := p.Params["engine.ignition.status"]
				if p.Lat == -33.868820 && p.Lon == 151.209290 &&
					p.SpeedKmh == 55 &&
					p.Params["alarm.type"] == float64(0) &&
					p.Params["alarm.state.enum"] == float64(1) &&
					!din && !ignition &&
					p.OccurredAt.Equal(time.Date(2025, 2, 18, 9, 16, 50, 101_000_000, time.UTC)) {
					n++
				}
			}
		}
		return n == 2
	})
	eventually(t, "the alarm end position", func() bool {
		for _, p := range plat.positions() {
			if p.Params["video.loss.alarm"] == false && p.Params["event.uuid"] == uuid {
				_, din := p.Params["din.1"]
				_, ignition := p.Params["engine.ignition.status"]
				return p.Lat == -33.900000 && p.Lon == 151.220000 &&
					p.Params["alarm.state.enum"] == float64(0) &&
					!din && !ignition &&
					p.OccurredAt.Equal(time.Date(2025, 2, 18, 9, 21, 0, 551_000_000, time.UTC))
			}
		}
		return false
	})

	// A plain position after the alarms carries the pending ignition and inputs, and no
	// alarm parameters; the next plain position carries none of the pending values.
	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the plain position after the alarms", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 {
				_, loss := p.Params["video.loss.alarm"]
				_, typ := p.Params["alarm.type"]
				_, uuid := p.Params["event.uuid"]
				_, state := p.Params["alarm.state.enum"]
				return !loss && !typ && !uuid && !state &&
					p.Params["engine.ignition.status"] == false &&
					p.Params["din.1"] == float64(1) &&
					p.Params["din.2"] == float64(1) &&
					p.Params["din.3"] == float64(0)
			}
		}
		return false
	})
	if _, err := c.Write(binary[1]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the second plain position without the pending values", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 && p.Params["position.valid"] == true {
				_, din := p.Params["din.1"]
				_, ignition := p.Params["engine.ignition.status"]
				if !din && !ignition && len(p.Params) == 1 {
					return true
				}
			}
		}
		return false
	})
	if seen := raw.Seen(); len(seen) != 0 {
		t.Fatalf("known alarms wrote a raw note: %+v", seen)
	}
}

func TestN9MAlarmWithoutPositionSitsAtLastFrame(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the last position before the alarm", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 {
				return true
			}
		}
		return false
	})

	const uuid = "4f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5c"
	// Four seconds before the fix, within the allowed minute.
	sendJSON(t, c, syntheticAlarmFrame(2, 1, 1, uuid, 1797701625, "", ""))
	eventually(t, "the alarm position at the last fix", func() bool {
		for _, p := range plat.positions() {
			if p.Params["motion.alarm"] == true {
				return p.Lat == -33.868820 && p.Lon == 151.209290 &&
					p.SpeedKmh == 0 && p.HeadingDeg == 99 && p.AltitudeM == 1209 &&
					p.Params["position.valid"] == false &&
					p.OccurredAt.Equal(time.Date(2026, 12, 19, 17, 33, 45, 101_000_000, time.UTC))
			}
		}
		return false
	})
}

func TestN9MAlarmUnknownKeepsRawNoteAndEmitsPosition(t *testing.T) {
	t.Parallel()
	addr, plat, raw := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	const uuid = "5f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5d"
	sendJSON(t, c, syntheticAlarmFrame(999, 1, 1, uuid, 1739870205, "", ""))
	eventually(t, "the unknown alarm position", func() bool {
		for _, p := range plat.positions() {
			if p.Params["event.uuid"] == uuid {
				return len(p.Params) == 5 &&
					p.Params["alarm.type"] == float64(999) &&
					p.Params["alarm.state.enum"] == float64(1) &&
					p.Params["alarm.event"] == true &&
					p.Params["position.valid"] == false &&
					p.Lat == 0 && p.Lon == 0 && p.SpeedKmh == 0 &&
					p.HeadingDeg == 0 && p.AltitudeM == 0
			}
		}
		return false
	})
	seen := raw.Seen()
	if len(seen) != 1 || seen[0].Kind != "alarm" || seen[0].Count != 1 {
		t.Fatalf("unknown alarm raw note: %+v", seen)
	}
}

func TestN9MAlarm105KeepsItsEventAndAddsPosition(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	sendFrame(t, c, sample(t, "alarm-1.json"))
	const uuid = "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"
	eventually(t, "the device_fault event and alarm start position", func() bool {
		event := false
		position := false
		plat.mu.Lock()
		for _, b := range plat.batches {
			for _, e := range b.Events {
				if e.Type == "device_fault" && e.Key == "00D204C553:n9m:"+uuid {
					event = true
				}
			}
			for _, p := range b.Positions {
				if p.Params["gnss.failure.alarm"] == true && p.Params["event.uuid"] == uuid &&
					p.Params["alarm.type"] == float64(105) {
					position = true
				}
			}
		}
		plat.mu.Unlock()
		return event && position
	})

	sendFrame(t, c, sample(t, "alarm-2.json"))
	eventually(t, "the alarm end position", func() bool {
		for _, p := range plat.positions() {
			if p.Params["gnss.failure.alarm"] == false && p.Params["event.uuid"] == uuid {
				return p.Lat == -33.918861 && p.Lon == 18.423300
			}
		}
		return false
	})
	time.Sleep(50 * time.Millisecond)
	plat.mu.Lock()
	events := 0
	for _, b := range plat.batches {
		events += len(b.Events)
	}
	plat.mu.Unlock()
	if events != 1 {
		t.Fatalf("alarm 105 emitted %d events, want 1 (start only)", events)
	}
}

// A covered camera and a lost video signal reach the platform as two faults, a resend under the
// key of the first copy.
func TestN9MFaultsReachThePlatformByName(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	faults := map[string]string{
		"6f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a51": "video.loss.alarm",
		"6f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a52": "video.blind.alarm",
	}
	for uuid, name := range faults {
		code := 0
		if name == "video.blind.alarm" {
			code = 1
		}
		frame := syntheticAlarmFrame(code, 1, 1, uuid, 1739870205, "", "")
		sendJSON(t, c, frame)
		sendJSON(t, c, frame)
	}
	eventually(t, "both faults and their resends", func() bool {
		plat.mu.Lock()
		defer plat.mu.Unlock()
		seen := map[string]int{}
		for _, b := range plat.batches {
			for _, e := range b.Events {
				for uuid, name := range faults {
					if e.Type == "device_fault" && e.Key == "00D204C553:n9m:"+uuid && e.Detail["reason"] == name {
						seen[name]++
					}
				}
			}
		}
		return seen["video.loss.alarm"] == 2 && seen["video.blind.alarm"] == 2
	})
}

func TestN9MAlarmTimesDoNotCollide(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	p := `{"C":0,"H":0,"J":"151.209290","S":0,"T":"20250218091650","V":0,"W":"-33.868820"}`
	const alarmUUID = "6f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5e"
	sendJSON(t, c, `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":1},"P":`+p+`},"SESSION":"s1"}`)
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, alarmUUID, 1739870205, p, ""))
	eventually(t, "the ordinary position and alarm at the same P.T with different times", func() bool {
		var ordinaryAt, alarmAt time.Time
		for _, pos := range plat.positions() {
			if pos.Params["event.uuid"] == alarmUUID {
				alarmAt = pos.OccurredAt
			} else if pos.Params["position.valid"] == true && pos.Params["engine.ignition.status"] == true {
				ordinaryAt = pos.OccurredAt
			}
		}
		return ordinaryAt.Equal(time.Date(2025, 2, 18, 9, 16, 50, 0, time.UTC)) &&
			alarmAt.Equal(time.Date(2025, 2, 18, 9, 16, 50, 101_000_000, time.UTC))
	})

	const uuidA = "7f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5f"
	const uuidB = "8f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5a"
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 7, uuidA, 1739870205, p, ""))
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 8, uuidB, 1739870205, p, ""))
	eventually(t, "two alarms in one second with consecutive CMDNOs", func() bool {
		var first, second time.Time
		for _, pos := range plat.positions() {
			switch pos.Params["event.uuid"] {
			case uuidA:
				first = pos.OccurredAt
			case uuidB:
				second = pos.OccurredAt
			}
		}
		return first.Before(second) &&
			first.Equal(time.Date(2025, 2, 18, 9, 16, 50, 107_000_000, time.UTC)) &&
			second.Equal(time.Date(2025, 2, 18, 9, 16, 50, 108_000_000, time.UTC))
	})

	sendJSON(t, c, syntheticAlarmFrame(0, 1, 7, uuidA, 1739870205, p, ""))
	eventually(t, "the resent alarm keeping its time", func() bool {
		n := 0
		var at time.Time
		for _, pos := range plat.positions() {
			if pos.Params["event.uuid"] != uuidA {
				continue
			}
			if n == 0 {
				at = pos.OccurredAt
			} else if !pos.OccurredAt.Equal(at) {
				return false
			}
			n++
		}
		return n == 2 && at.Equal(time.Date(2025, 2, 18, 9, 16, 50, 107_000_000, time.UTC))
	})
}

func TestN9MAlarmKeepsLastFixAcrossPositionWithoutFix(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the last fix before the alarm", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 && p.Params["position.valid"] == true {
				return true
			}
		}
		return false
	})

	sendJSON(t, c, `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":1},"P":{"C":100,"H":50,"J":"20.000000","S":100,"T":"20261219173355","V":1,"W":"10.000000"}},"SESSION":"s1"}`)
	eventually(t, "the ordinary position without a fix", func() bool {
		for _, p := range plat.positions() {
			if p.Lat == 10 && p.Lon == 20 && p.Params["position.valid"] == false {
				return true
			}
		}
		return false
	})

	const uuid = "af2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"
	sendJSON(t, c, syntheticAlarmFrame(2, 1, 1, uuid, 1797701636, "", ""))
	eventually(t, "the alarm position at the kept last fix", func() bool {
		for _, p := range plat.positions() {
			if p.Params["motion.alarm"] == true {
				return p.Lat == -33.868820 && p.Lon == 151.209290 &&
					p.SpeedKmh == 0 && p.HeadingDeg == 99 && p.AltitudeM == 1209 &&
					p.Params["position.valid"] == false &&
					p.OccurredAt.Equal(time.Date(2026, 12, 19, 17, 33, 56, 101_000_000, time.UTC))
			}
		}
		return false
	})
}

func TestN9MAlarmOlderThanLastFixHasNoPlace(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the last fix before the old alarm", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 && p.Params["position.valid"] == true {
				return true
			}
		}
		return false
	})

	const uuid = "bf2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5c"
	// More than a minute before the fix at 17:33:49.
	sendJSON(t, c, syntheticAlarmFrame(2, 1, 1, uuid, 1797701400, "", ""))
	eventually(t, "the old alarm without a place", func() bool {
		for _, p := range plat.positions() {
			if p.Params["motion.alarm"] == true && p.Params["event.uuid"] == uuid {
				return p.Lat == 0 && p.Lon == 0 && p.SpeedKmh == 0 &&
					p.HeadingDeg == 0 && p.AltitudeM == 0 &&
					p.Params["position.valid"] == false &&
					p.OccurredAt.Equal(time.Date(2026, 12, 19, 17, 30, 0, 101_000_000, time.UTC))
			}
		}
		return false
	})
}

// A UTC alarm on a recorder that declares UTC+3 reaches the sink at its own UTC time, with
// and without a fix, and does not teach the clock book another zone.
func TestN9MAlarmOnUTCRecorderKeepsTheAlarmTime(t *testing.T) {
	base := time.Date(2026, 12, 23, 9, 16, 45, 0, time.UTC)
	for _, valid := range []bool{true, false} {
		t.Run(fmt.Sprintf("valid=%v", valid), func(t *testing.T) {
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
			v := 1
			if valid {
				v = 0
			}
			p := fmt.Sprintf(`{"C":0,"H":120,"J":"151.209290","S":5500,"T":"20261223091650","V":%d,"W":"-33.868820"}`, v)
			const uuid = "df2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"
			sendJSON(t, c, syntheticAlarmFrame(105, 1, 1, uuid, base.Unix(), p, ""))
			got := waitPositions(t, plat, 1)
			wantPos := time.Date(2026, 12, 23, 9, 16, 50, 101_000_000, time.UTC)
			if !got[0].OccurredAt.Equal(wantPos) {
				t.Fatalf("stored position time %s, want %s", got[0].OccurredAt, wantPos)
			}
			if got[0].Params["position.valid"] != valid {
				t.Fatalf("position.valid = %v, want %v", got[0].Params["position.valid"], valid)
			}
			eventually(t, "the device_fault event at the alarm time", func() bool {
				return plat.seen(func(b contract.Batch) bool {
					for _, e := range b.Events {
						if e.Type == "device_fault" && e.Key == "00D204C553:n9m:"+uuid {
							return e.OccurredAt.Equal(time.Date(2026, 12, 23, 9, 16, 50, 0, time.UTC))
						}
					}
					return false
				})
			})
			if off, ok := books.Offset("00D204C553"); !ok || off != 3*time.Hour {
				t.Fatalf("alarm changed the clock offset to %v %v", off, ok)
			}
		})
	}
}

func TestN9MAlarmStartSortsBeforeEndAtWrap(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	const uuid = "cf2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5d"
	p := `{"C":0,"H":0,"J":"151.209290","S":0,"T":"20250218091650","V":0,"W":"-33.868820"}`
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 899, uuid, 1739870205, p, ""))
	sendJSON(t, c, syntheticAlarmFrame(0, 0, 900, uuid, 1739870205, p, ""))
	eventually(t, "the start at .549 before the end at .550", func() bool {
		var startAt, endAt time.Time
		var haveStart, haveEnd bool
		for _, pos := range plat.positions() {
			if pos.Params["event.uuid"] != uuid {
				continue
			}
			if pos.Params["video.loss.alarm"] == true {
				startAt, haveStart = pos.OccurredAt, true
			}
			if pos.Params["video.loss.alarm"] == false {
				endAt, haveEnd = pos.OccurredAt, true
			}
		}
		return haveStart && haveEnd && startAt.Before(endAt) &&
			startAt.Equal(time.Date(2025, 2, 18, 9, 16, 50, 549_000_000, time.UTC)) &&
			endAt.Equal(time.Date(2025, 2, 18, 9, 16, 50, 550_000_000, time.UTC))
	})
}
