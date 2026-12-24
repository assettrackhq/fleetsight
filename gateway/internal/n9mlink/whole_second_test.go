// Whole-second N9M positions in one second get distinct milliseconds so the server
// keeps them; an exact repeat keeps its time and alarms stay clear of them.
package n9mlink

import (
	"encoding/binary"
	"fmt"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/routly/gateway/internal/contract"
)

func syntheticBinaryPositionFrame(clock string) []byte {
	const sign = uint32(1) << 31
	payload := make([]byte, n9m.BinaryPayloadLen)
	binary.BigEndian.PutUint32(payload[4:8], 151209290)
	binary.BigEndian.PutUint32(payload[8:12], sign|33868820)
	binary.BigEndian.PutUint32(payload[16:20], 9940)
	binary.BigEndian.PutUint32(payload[20:24], 1209)
	copy(payload[24:38], clock)
	frame := make([]byte, n9m.HeaderLen)
	frame[0] = 0x08
	binary.BigEndian.PutUint16(frame[1:3], uint16(n9m.FrameTypeBinary))
	frame[5] = byte(len(payload) >> 16)
	frame[6] = byte(len(payload) >> 8)
	frame[7] = byte(len(payload))
	frame[8] = 0x52
	return append(frame, payload...)
}

func syntheticIOPositionFrame(clock string, acc int) string {
	return fmt.Sprintf(`{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":%d},"IO":[{"NAME":"Sensor1","NSER":"S1","S":1,"SNO":1},{"NAME":"Sensor2","NSER":"S2","S":0,"SNO":2}],"P":{"C":100,"H":0,"J":"151.209290","S":0,"T":%q,"V":1,"W":"-33.868820"}},"SESSION":"s1"}`, acc, clock)
}

func TestN9MWholeSecondBinaryAndIOStatusBothArrive(t *testing.T) {
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	const second = "20261219173349"
	if _, err := c.Write(syntheticBinaryPositionFrame(second)); err != nil {
		t.Fatal(err)
	}
	sendJSON(t, c, syntheticIOPositionFrame(second, 1))

	eventually(t, "the binary and IOStatus positions 1 ms apart", func() bool {
		var binaryAt, ioAt time.Time
		var binaryOK, ioOK bool
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 && p.Params["engine.ignition.status"] == nil {
				binaryAt, binaryOK = p.OccurredAt, true
			}
			if p.HeadingDeg == 1 && p.Params["engine.ignition.status"] == true &&
				p.Params["din.1"] == float64(1) && p.Params["din.2"] == float64(0) {
				ioAt, ioOK = p.OccurredAt, true
			}
		}
		return binaryOK && ioOK &&
			binaryAt.Equal(time.Date(2026, 12, 19, 17, 33, 49, 0, time.UTC)) &&
			ioAt.Equal(time.Date(2026, 12, 19, 17, 33, 49, 1_000_000, time.UTC))
	})
}

func TestN9MWholeSecondExactRepeatKeepsTime(t *testing.T) {
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	const second = "20261219173349"
	frame := syntheticIOPositionFrame(second, 1)
	sendJSON(t, c, frame)
	sendJSON(t, c, frame)

	eventually(t, "two exact repeats at the same time", func() bool {
		var at []time.Time
		for _, p := range plat.positions() {
			if p.HeadingDeg == 1 && p.Params["engine.ignition.status"] == true {
				at = append(at, p.OccurredAt)
			}
		}
		return len(at) >= 2 &&
			at[0].Equal(time.Date(2026, 12, 19, 17, 33, 49, 0, time.UTC)) &&
			at[1].Equal(at[0])
	})
}

func TestN9MNextWholeSecondStartsAtZero(t *testing.T) {
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	sendJSON(t, c, syntheticIOPositionFrame("20261219173349", 1))
	sendJSON(t, c, syntheticIOPositionFrame("20261219173349", 0))
	sendJSON(t, c, syntheticIOPositionFrame("20261219173350", 1))

	eventually(t, "the next second back at .000", func() bool {
		var trueAt []time.Time
		var secondAt time.Time
		haveSecond := false
		for _, p := range plat.positions() {
			if p.Params["engine.ignition.status"] == true {
				trueAt = append(trueAt, p.OccurredAt)
			}
			if p.Params["engine.ignition.status"] == false {
				secondAt, haveSecond = p.OccurredAt, true
			}
		}
		return len(trueAt) >= 2 && haveSecond &&
			trueAt[0].Equal(time.Date(2026, 12, 19, 17, 33, 49, 0, time.UTC)) &&
			secondAt.Equal(time.Date(2026, 12, 19, 17, 33, 49, 1_000_000, time.UTC)) &&
			trueAt[1].Equal(time.Date(2026, 12, 19, 17, 33, 50, 0, time.UTC))
	})
}

func TestN9MAlarmBetweenWholeSecondPositionsCollidesWithNeither(t *testing.T) {
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	const second = "20261219173349"
	const uuid = "9f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"
	p := `{"C":100,"H":0,"J":"151.209290","S":0,"T":"20261219173349","V":1,"W":"-33.868820"}`
	sendJSON(t, c, syntheticIOPositionFrame(second, 1))
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, uuid, 1797701629, p, ""))
	sendJSON(t, c, syntheticIOPositionFrame(second, 0))

	eventually(t, "ordinary positions at .000 and .001 with the alarm at .101", func() bool {
		var alarmAt, firstAt, secondAt time.Time
		var haveFirst, haveSecond, haveAlarm bool
		for _, pos := range plat.positions() {
			switch {
			case pos.Params["event.uuid"] == uuid:
				alarmAt, haveAlarm = pos.OccurredAt, true
			case pos.Params["engine.ignition.status"] == true:
				firstAt, haveFirst = pos.OccurredAt, true
			case pos.Params["engine.ignition.status"] == false:
				secondAt, haveSecond = pos.OccurredAt, true
			}
		}
		return haveFirst && haveSecond && haveAlarm &&
			firstAt.Equal(time.Date(2026, 12, 19, 17, 33, 49, 0, time.UTC)) &&
			secondAt.Equal(time.Date(2026, 12, 19, 17, 33, 49, 1_000_000, time.UTC)) &&
			alarmAt.Equal(time.Date(2026, 12, 19, 17, 33, 49, 101_000_000, time.UTC))
	})
}

func TestN9MWholeSecondInterleavedSecondKeepsItsOwnMillisecond(t *testing.T) {
	ln := &link{}
	base := time.Date(2026, 12, 19, 17, 33, 49, 0, time.UTC)
	a := contract.Position{OccurredAt: base, HeadingDeg: 1}
	b := contract.Position{OccurredAt: base.Add(time.Second), HeadingDeg: 2}
	c := contract.Position{OccurredAt: base, HeadingDeg: 3}
	for _, pos := range []*contract.Position{&a, &b, &c} {
		ln.spaceWholeSecond(pos)
	}
	want := []time.Time{base, base.Add(time.Second), base.Add(time.Millisecond)}
	for i, pos := range []*contract.Position{&a, &b, &c} {
		if !pos.OccurredAt.Equal(want[i]) {
			t.Fatalf("position %d at %v, want %v", i, pos.OccurredAt, want[i])
		}
	}
}

func TestN9MWholeSecondExactRepeatReusesItsMillisecond(t *testing.T) {
	ln := &link{}
	base := time.Date(2026, 12, 19, 17, 33, 49, 0, time.UTC)
	a := contract.Position{OccurredAt: base, HeadingDeg: 1, ReceivedAt: base.Add(-time.Hour)}
	b := contract.Position{OccurredAt: base, HeadingDeg: 2}
	again := contract.Position{OccurredAt: base, HeadingDeg: 1, ReceivedAt: base}
	for _, pos := range []*contract.Position{&a, &b, &again} {
		ln.spaceWholeSecond(pos)
	}
	if !a.OccurredAt.Equal(base) || !b.OccurredAt.Equal(base.Add(time.Millisecond)) ||
		!again.OccurredAt.Equal(base) {
		t.Fatalf("offsets %v, %v, %v; want 0, 1, 0 ms", a.OccurredAt, b.OccurredAt, again.OccurredAt)
	}
}

func TestN9MWholeSecondMemoryEvictsOldestSecond(t *testing.T) {
	ln := &link{}
	base := time.Date(2026, 12, 19, 17, 33, 49, 0, time.UTC)
	first := contract.Position{OccurredAt: base, HeadingDeg: 1}
	second := contract.Position{OccurredAt: base, HeadingDeg: 2}
	ln.spaceWholeSecond(&first)
	ln.spaceWholeSecond(&second)
	for i := 1; i <= maxWholeSeconds; i++ {
		other := contract.Position{OccurredAt: base.Add(time.Duration(i) * time.Second), HeadingDeg: 10}
		ln.spaceWholeSecond(&other)
	}
	revisit := contract.Position{OccurredAt: base, HeadingDeg: 2}
	ln.spaceWholeSecond(&revisit)
	if !revisit.OccurredAt.Equal(base) {
		t.Fatalf("evicted second revisited at %v, want %v", revisit.OccurredAt, base)
	}
}

func TestN9MWholeSecondLeavesSubSecondTimeUnchanged(t *testing.T) {
	ln := &link{}
	at := time.Date(2026, 12, 19, 17, 33, 49, 123456789, time.UTC)
	pos := contract.Position{OccurredAt: at, HeadingDeg: 1}
	ln.spaceWholeSecond(&pos)
	if !pos.OccurredAt.Equal(at) {
		t.Fatalf("position at %v, want unchanged %v", pos.OccurredAt, at)
	}
}

func TestN9MRepeatAcrossTelemetryKeepsItsTimeAndLeavesTheValues(t *testing.T) {
	const first, next = "20261219173349", "20261219173350"
	at := time.Date(2026, 12, 19, 17, 33, 49, 0, time.UTC)
	a := syntheticIOPositionFrame(first, 1)
	b := syntheticIOPositionFrame(next, 0)
	const telemetry = ""
	for _, tc := range []struct {
		name    string
		frames  []string
		offsets []time.Duration
		carrier int
	}{
		{"between", []string{a, telemetry, b, a}, []time.Duration{0, time.Second, 0}, 1},
		{"before", []string{telemetry, a, b, a}, []time.Duration{0, time.Second, 0}, 0},
		{"before-repeat", []string{a, telemetry, a, b}, []time.Duration{0, 0, time.Second}, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			addr, plat, _ := newRig(t)
			c, _ := connectTestRecorder(t, addr)
			for _, frame := range tc.frames {
				if frame == telemetry {
					sendFrame(t, c, sample(t, "telemetry-02.json"))
				} else {
					sendJSON(t, c, frame)
				}
			}
			got := waitPositions(t, plat, len(tc.offsets))
			for i, offset := range tc.offsets {
				if !got[i].OccurredAt.Equal(at.Add(offset)) {
					t.Errorf("position %d at %v, want %v", i, got[i].OccurredAt, at.Add(offset))
				}
				voltage := got[i].Params["external.powersource.voltage"]
				if carries := voltage == float64(1240); carries != (i == tc.carrier) {
					t.Errorf("position %d voltage %v, want it on position %d only", i, voltage, tc.carrier)
				}
			}
		})
	}
}
