// The canonical N9M values over a real recorder link: a source-supported false survives,
// missing data adds no key, FAULT.TYPE stays raw, and a positionless alarm keeps its named value.
package n9mlink

import (
	"reflect"
	"testing"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/routly/gateway/internal/contract"
	"github.com/assettrackhq/routly/gateway/internal/decode"
)

func assertNoN9MCanonical(t *testing.T, label string, p contract.Position, allowed ...string) {
	t.Helper()
	keep := map[string]bool{}
	for _, name := range allowed {
		keep[name] = true
	}
	for _, src := range decode.N9MCanonical() {
		if keep[src.Name] {
			continue
		}
		if v, ok := p.Params[src.Name]; ok {
			t.Errorf("%s emitted canonical %s = %#v", label, src.Name, v)
		}
	}
}

func TestN9MCanonicalMultiDINDoesNotRenumber(t *testing.T) {
	t.Parallel()
	params := (&decode.Decoder{}).N9MInputs([]n9m.Input{
		{No: 10, State: 0},
		{No: 2, State: 1},
		{No: 6, State: 0},
	})
	want := map[string]any{"din.2": 1, "din.6": 0, "din.10": 0}
	if !reflect.DeepEqual(params, want) {
		t.Fatalf("multi-DIN values: got %#v want %#v", params, want)
	}
}

func TestN9MCanonicalValuesFromFixturesOverLink(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	// Before any telemetry or alarm, a position carries neither ignition nor an alarm value.
	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the bare binary position", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg != 99 || p.Params["position.valid"] != true {
				continue
			}
			if _, ok := p.Params[decode.N9MEngineIgnition]; ok {
				t.Fatalf("bare position carried ignition: %+v", p.Params)
			}
			assertNoN9MCanonical(t, "bare binary position", p)
			return true
		}
		return false
	})

	// telemetry-01 carries ACCSTATUS=0: false reaches the next position, not an omitted key.
	sendFrame(t, c, sample(t, "telemetry-01.json"))
	if _, err := c.Write(syntheticBinaryPositionFrame("20261219173350")); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the witnessed false ignition", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg != 99 || p.OccurredAt.Unix() != 1797701630 {
				continue
			}
			v, ok := p.Params[decode.N9MEngineIgnition]
			if !ok || v != false {
				t.Fatalf("witnessed false ignition: %#v, present %v", v, ok)
			}
			assertNoN9MCanonical(t, "telemetry-01 position", p, decode.N9MEngineIgnition)
			return true
		}
		return false
	})

	// io-status-info keeps raw din.<No> values, including din.3=0, beside no canonical alarm.
	sendFrame(t, c, sample(t, "io-status-info.json"))
	if _, err := c.Write(syntheticBinaryPositionFrame("20261219173351")); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the numbered inputs on the next position", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg != 99 || p.Params["din.1"] != float64(1) {
				continue
			}
			if p.Params["din.2"] != float64(1) || p.Params["din.3"] != float64(0) {
				t.Fatalf("numbered inputs: %+v", p.Params)
			}
			assertNoN9MCanonical(t, "io-status-info position", p)
			return true
		}
		return false
	})

	// telemetry-03 carries FAULT.TYPE=1: it rides as raw fault.code and raises no alarm.
	sendFrame(t, c, sample(t, "telemetry-03.json"))
	if _, err := c.Write(syntheticBinaryPositionFrame("20261219173352")); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the raw FAULT.TYPE value", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg != 99 || p.Params["fault.code"] == nil {
				continue
			}
			if p.Params["fault.code"] != float64(1) {
				t.Fatalf("fault.code: %#v", p.Params["fault.code"])
			}
			assertNoN9MCanonical(t, "FAULT.TYPE position", p)
			return true
		}
		return false
	})
}

func TestN9MCanonicalPositionlessAlarmReachesSink(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	const uuid = "ef2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, uuid, 1739870205, "", ""))
	eventually(t, "the positionless alarm start", func() bool {
		for _, p := range plat.positions() {
			if p.Params["event.uuid"] != uuid {
				continue
			}
			if p.Params["video.loss.alarm"] != true {
				t.Fatalf("positionless start lost named value: %+v", p.Params)
			}
			if p.Params["position.valid"] != false || p.Lat != 0 || p.Lon != 0 {
				t.Fatalf("positionless start gained a place: %+v", p)
			}
			assertNoN9MCanonical(t, "positionless start", p, decode.N9MVideoLossAlarm)
			return true
		}
		return false
	})

	sendJSON(t, c, syntheticAlarmFrame(0, 0, 2, uuid, 1739870460, "", ""))
	eventually(t, "the positionless alarm end", func() bool {
		for _, p := range plat.positions() {
			if p.Params["event.uuid"] != uuid || p.Params["alarm.state.enum"] != float64(0) {
				continue
			}
			v, ok := p.Params["video.loss.alarm"]
			if !ok || v != false {
				t.Fatalf("positionless end lost witnessed false: %#v, present %v", v, ok)
			}
			if p.Params["position.valid"] != false || p.Lat != 0 || p.Lon != 0 {
				t.Fatalf("positionless end gained a place: %+v", p)
			}
			assertNoN9MCanonical(t, "positionless end", p, decode.N9MVideoLossAlarm)
			return true
		}
		return false
	})
}
