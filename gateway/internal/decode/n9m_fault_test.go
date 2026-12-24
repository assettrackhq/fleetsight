package decode

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// Each supported fault, by the ALARMTYPE that carries it on the wire.
var n9mFaultCodes = map[int]string{
	0:   "video.loss.alarm",
	1:   "video.blind.alarm",
	3:   "storage.media.malfunction",
	9:   "low.voltage.alarm",
	21:  "gnss.antenna.disconnected.alarm",
	38:  "shutdown.alarm",
	55:  "gnss.failure.alarm",
	105: "gnss.failure.alarm",
}

func TestN9MFaultFramesNameTheirFault(t *testing.T) {
	d := newDecoder()
	last := Frame{Ident: "00D2000001"}
	reached := map[string]bool{}
	for code, name := range n9mFaultCodes {
		start := n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 1, ""))
		e, ok := d.N9MAlarm(last, start)
		if !ok || e.Type != "device_fault" || e.Detail["reason"] != name {
			t.Errorf("code %d: event %+v (%v), want a device_fault for %s", code, e, ok, name)
		}
		if d.N9MAlarmParams(start)[name] != true {
			t.Errorf("code %d: the position does not carry %s", code, name)
		}
		if _, ok := d.N9MAlarm(last, n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 0, ""))); ok {
			t.Errorf("code %d: the end became an event", code)
		}
		reached[name] = true
	}
	for name := range n9mFaults {
		if !reached[name] {
			t.Errorf("no frame reaches %s", name)
		}
	}
}

// Driver, road and motion alarms, a type 56 without its ST, and an unlisted code are no fault.
func TestN9MOtherAlarmsAreNoFault(t *testing.T) {
	d := newDecoder()
	for key, name := range n9mAlarmNames {
		if n9mFaults[name] {
			continue
		}
		extra := ""
		if key.code == 56 {
			extra = `"ST":` + string(mustJSON(t, key.sub))
		}
		a := n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(key.code, 1, extra))
		if e, ok := d.N9MAlarm(Frame{Ident: "00D2000001"}, a); ok {
			t.Errorf("%+v (%s) became %+v", key, name, e)
		}
	}
	for _, code := range []int{56, 999} {
		a := n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 1, ""))
		if e, ok := d.N9MAlarm(Frame{Ident: "00D2000001"}, a); ok {
			t.Errorf("code %d became %+v", code, e)
		}
	}
}

func mustJSON(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestN9MFaultsAreInTheCatalog(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "packages", "contract", "fixtures", "device-faults.json"))
	if err != nil {
		t.Fatal(err)
	}
	var list []string
	if err := json.Unmarshal(raw, &list); err != nil {
		t.Fatal(err)
	}
	catalog := map[string]bool{}
	for _, name := range list {
		catalog[name] = true
	}
	for name := range n9mFaults {
		if !catalog[name] {
			t.Errorf("%q is not in packages/contract/fixtures/device-faults.json", name)
		}
	}
	// The one reason another protocol sends, from teltonika/mapping.
	if !catalog["jamming"] {
		t.Error("jamming is not in packages/contract/fixtures/device-faults.json")
	}
}
