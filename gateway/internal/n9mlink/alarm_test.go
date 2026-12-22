// Alarms reach the platform as positions carrying standard parameters, on both start and
// end, and the alarm's booleans do not stay on the link for the next ordinary position.
package n9mlink

import (
	"fmt"
	"testing"
	"time"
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
	addr, plat, raw := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	// Pending inputs ride on the alarm's own position, as they would on any next position.
	sendFrame(t, c, sample(t, "io-status-info.json"))

	const uuid = "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"
	pStart := `{"C":0,"H":0,"J":"151.209290","S":5500,"T":"20250218091650","V":0,"W":"-33.868820"}`
	pEnd := `{"C":0,"H":0,"J":"151.220000","S":0,"T":"20250218092100","V":0,"W":"-33.900000"}`
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, uuid, 1739870205, pStart, ""))
	sendJSON(t, c, syntheticAlarmFrame(0, 0, 1, uuid, 1739870460, pEnd, ""))

	eventually(t, "the alarm start position", func() bool {
		for _, p := range plat.positions() {
			if p.Params["video.loss.alarm"] == true {
				return p.Lat == -33.868820 && p.Lon == 151.209290 &&
					p.SpeedKmh == 55 &&
					p.Params["alarm.type"] == float64(0) &&
					p.Params["event.uuid"] == uuid &&
					p.Params["din.1"] == float64(1) &&
					p.OccurredAt.Equal(time.Date(2025, 2, 18, 9, 16, 50, 101_000_000, time.UTC))
			}
		}
		return false
	})
	eventually(t, "the alarm end position", func() bool {
		for _, p := range plat.positions() {
			if p.Params["video.loss.alarm"] == false && p.Params["event.uuid"] == uuid {
				return p.Lat == -33.900000 && p.Lon == 151.220000 &&
					p.OccurredAt.Equal(time.Date(2025, 2, 18, 9, 21, 0, 101_000_000, time.UTC))
			}
		}
		return false
	})

	// A plain position after the alarm carries neither the alarm's booleans nor the
	// inputs already delivered on the alarm position.
	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the plain position after the alarm", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 {
				_, loss := p.Params["video.loss.alarm"]
				_, typ := p.Params["alarm.type"]
				_, uuid := p.Params["event.uuid"]
				_, input := p.Params["din.1"]
				return !loss && !typ && !uuid && !input
			}
		}
		return false
	})
	if seen := raw.Seen(); len(seen) != 0 {
		t.Fatalf("known alarms wrote a raw note: %+v", seen)
	}
}

func TestN9MAlarmWithoutPositionSitsAtLastFrame(t *testing.T) {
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
	sendJSON(t, c, syntheticAlarmFrame(2, 1, 1, uuid, 1739870205, "", ""))
	eventually(t, "the alarm position at the last frame", func() bool {
		for _, p := range plat.positions() {
			if p.Params["motion.alarm"] == true {
				return p.Lat == -33.868820 && p.Lon == 151.209290 &&
					p.Params["position.valid"] == true &&
					p.OccurredAt.Equal(time.Date(2025, 2, 18, 9, 16, 45, 101_000_000, time.UTC))
			}
		}
		return false
	})
}

func TestN9MAlarmUnknownKeepsRawNoteAndEmitsPosition(t *testing.T) {
	addr, plat, raw := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	const uuid = "5f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5d"
	sendJSON(t, c, syntheticAlarmFrame(999, 1, 1, uuid, 1739870205, "", ""))
	eventually(t, "the unknown alarm position", func() bool {
		for _, p := range plat.positions() {
			if p.Params["event.uuid"] == uuid {
				return len(p.Params) == 3 &&
					p.Params["alarm.type"] == float64(999) &&
					p.Params["position.valid"] == false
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

func TestN9MAlarmTimesDoNotCollide(t *testing.T) {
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
