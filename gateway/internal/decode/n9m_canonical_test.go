package decode

import (
	"reflect"
	"testing"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/routly/gateway/internal/contract"
)

func assertNoN9MCanonical(t *testing.T, label string, params map[string]any) {
	t.Helper()
	for _, src := range N9MCanonical() {
		if v, ok := params[src.Name]; ok {
			t.Errorf("%s emitted canonical %s = %#v", label, src.Name, v)
		}
	}
}

func TestN9MCanonicalSourceMapIsExact(t *testing.T) {
	want := []N9MSource{
		{Name: "engine.ignition.status", Raws: []string{"POWERINFO.ACCSTATUS", "PARAMETER.ACC.A"}},
		{Name: "gnss.failure.alarm", Raws: []string{"ALARMTYPE"}, Codes: []int{55, 105}},
		{Name: "video.loss.alarm", Raws: []string{"ALARMTYPE"}, Codes: []int{0}},
		{Name: "video.blind.alarm", Raws: []string{"ALARMTYPE"}, Codes: []int{1}},
		{Name: "low.voltage.alarm", Raws: []string{"ALARMTYPE"}, Codes: []int{9}},
		{Name: "emergency.alarm", Raws: []string{"ALARMTYPE"}, Codes: []int{7}},
		{Name: "shutdown.alarm", Raws: []string{"ALARMTYPE"}, Codes: []int{38}},
		{Name: "storage.media.malfunction", Raws: []string{"ALARMTYPE"}, Codes: []int{3}},
	}
	if got := N9MCanonical(); !reflect.DeepEqual(got, want) {
		t.Fatalf("canonical source map:\n got %+v\nwant %+v", got, want)
	}

	// Every canonical alarm code raises the canonical name, and no canonical field is
	// FAULT.TYPE, a card figure or a numbered input.
	for _, src := range N9MCanonical() {
		for _, code := range src.Codes {
			if got := n9mAlarmNames[n9mAlarmKey{code: code}]; got != src.Name {
				t.Errorf("alarm code %d maps to %q, want %q", code, got, src.Name)
			}
		}
	}
	if N9MInputName(1) != "din.1" || N9MInputName(12) != "din.12" {
		t.Fatalf("numbered input names: %q %q", N9MInputName(1), N9MInputName(12))
	}

	// A caller cannot change the map used by the decoder or alarm table.
	got := N9MCanonical()
	got[0].Name = "changed"
	got[1].Raws[0] = "changed"
	got[1].Codes[0] = 999
	if again := N9MCanonical(); !reflect.DeepEqual(again, want) {
		t.Fatalf("canonical map changed through its answer: %+v", again)
	}
}

func TestN9MCanonicalSourceStatesAndMissingData(t *testing.T) {
	d := newDecoder()

	// telemetry-01 carries POWERINFO.ACCSTATUS=0: a witnessed false survives.
	params, _, err := d.N9MTelemetry(n9mSample(t, "telemetry-01.json"))
	if err != nil {
		t.Fatal(err)
	}
	if v, ok := params[N9MEngineIgnition]; !ok || v != false {
		t.Fatalf("witnessed false ignition: %#v, present %v", v, ok)
	}
	for _, src := range N9MCanonical() {
		if src.Name == N9MEngineIgnition {
			continue
		}
		if v, ok := params[src.Name]; ok {
			t.Fatalf("telemetry-01 emitted %s = %#v", src.Name, v)
		}
	}

	// An absent ACCSTATUS is unavailable, not false.
	m, err := n9m.Parse([]byte(`{"TASKID":"t","POWERINFO":{"POWEROFFREASON":12}}`))
	if err != nil {
		t.Fatal(err)
	}
	params, _, err = d.N9MTelemetry(m)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := params[N9MEngineIgnition]; ok {
		t.Fatalf("missing ACCSTATUS became ignition: %+v", params)
	}
	if params["power.off.reason"] != 12 {
		t.Fatalf("other telemetry lost: %+v", params)
	}

	// telemetry-03 carries generic FAULT.TYPE=1: it stays raw fault.code, never a canonical
	// field or an automatic alarm.
	params, _, err = d.N9MTelemetry(n9mSample(t, "telemetry-03.json"))
	if err != nil {
		t.Fatal(err)
	}
	if len(params) != 1 || params["fault.code"] != 1 {
		t.Fatalf("FAULT.TYPE telemetry: %+v", params)
	}
	assertNoN9MCanonical(t, "FAULT.TYPE telemetry", params)

	// An IO status without ACC carries no ignition key, and missing coordinates never
	// synthesize GNSS failure.
	raw := `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"P":{"C":0,"H":0,"J":"151.209290","S":0,"T":"20261219173420","V":0,"W":"-33.868820"}}}`
	m, err = n9m.Parse([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	st, err := m.IOStatus(d.LocOf(n9mTestIdent))
	if err != nil {
		t.Fatal(err)
	}
	if st.Ignition != nil {
		t.Fatalf("missing ACC.A became ignition %v", *st.Ignition)
	}
	pos, _ := d.N9MPosition(n9mTestIdent, st.Position, st.Ignition)
	for _, name := range []string{N9MEngineIgnition, N9MGnssFailureAlarm} {
		if v, ok := pos.Params[name]; ok {
			t.Fatalf("position without %s emitted it as %#v", name, v)
		}
	}

	// A zero binary position is invalid, with neither ignition nor GNSS failure.
	binaryPos, _ := d.N9MBinaryPosition(n9mTestIdent, &n9m.BinaryPosition{})
	if binaryPos.Params["position.valid"] != false {
		t.Fatalf("zero binary position valid: %+v", binaryPos.Params)
	}
	if _, ok := binaryPos.Params[N9MEngineIgnition]; ok {
		t.Fatalf("binary position carried ignition: %+v", binaryPos.Params)
	}
	if _, ok := binaryPos.Params[N9MGnssFailureAlarm]; ok {
		t.Fatalf("zero binary position raised GNSS failure: %+v", binaryPos.Params)
	}

	// Numbered inputs stay raw din.<No> values, including a witnessed zero.
	m = n9mSample(t, "io-status-info.json")
	st, err = m.IOStatus(d.LocOf(n9mTestIdent))
	if err != nil {
		t.Fatal(err)
	}
	inputs := d.N9MInputs(st.Inputs)
	if inputs["din.1"] != 1 || inputs["din.2"] != 1 || inputs["din.3"] != 0 || len(inputs) != 3 {
		t.Fatalf("numbered inputs: %+v", inputs)
	}
	assertNoN9MCanonical(t, "numbered inputs", inputs)

	// An explicit IO ACC.A=0 is a witnessed false, not a missing value.
	m, err = n9m.Parse([]byte(`{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":0}}}`))
	if err != nil {
		t.Fatal(err)
	}
	st, err = m.IOStatus(d.LocOf(n9mTestIdent))
	if err != nil {
		t.Fatal(err)
	}
	if st.Ignition == nil || *st.Ignition != false {
		t.Fatalf("witnessed false IO ignition: %v", st.Ignition)
	}
}

func TestN9MCanonicalAlarmCodesStartEndAndMissing(t *testing.T) {
	d := newDecoder()
	for _, src := range N9MCanonical() {
		for _, code := range src.Codes {
			start := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 1, "")))
			if v, ok := start[src.Name]; !ok || v != true {
				t.Errorf("alarm %d start %s = %#v, present %v", code, src.Name, v, ok)
			}
			for _, other := range N9MCanonical() {
				if other.Name == src.Name {
					continue
				}
				if v, ok := start[other.Name]; ok {
					t.Errorf("alarm %d start also set %s = %#v", code, other.Name, v)
				}
			}

			end := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 0, "")))
			if v, ok := end[src.Name]; !ok || v != false {
				t.Errorf("alarm %d end %s = %#v, present %v", code, src.Name, v, ok)
			}

			pre := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 2, "")))
			if v, ok := pre[src.Name]; ok {
				t.Errorf("alarm %d cmdtype 2 set %s = %#v, want absent", code, src.Name, v)
			}
		}
	}
}

func TestN9MPositionlessAlarmKeepsNamedValue(t *testing.T) {
	d := newDecoder()
	raw := func(cmd int) string {
		return n9mAlarmParamsJSON(105, cmd, "")
	}
	start := n9mAlarmFromJSON(t, d, raw(1))
	params := d.N9MAlarmParams(start)
	if params[N9MGnssFailureAlarm] != true {
		t.Fatalf("positionless alarm start lost its named value: %+v", params)
	}
	pos := d.N9MAlarmPosition(n9mTestIdent, contract.Position{}, start)
	if pos.Params["position.valid"] != false || pos.Lat != 0 || pos.Lon != 0 {
		t.Fatalf("positionless alarm gained a place: %+v", pos)
	}

	end := n9mAlarmFromJSON(t, d, raw(0))
	endParams := d.N9MAlarmParams(end)
	if v, ok := endParams[N9MGnssFailureAlarm]; !ok || v != false {
		t.Fatalf("positionless alarm end lost its witnessed false: %+v", endParams)
	}
}

func TestN9MCanonicalNamesAbsentFromForeignProtocols(t *testing.T) {
	for _, tc := range []struct {
		name string
		d    *Decoder
	}{
		{"jt808", newDecoder()},
		{"jimi-profile", jimiDecoder()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := report(t, 0, 0b11, 624)
			res := tc.d.Location("869951030000001", m, 0)
			assertNoN9MCanonical(t, tc.name, res.Position.Params)
			for _, alarmName := range res.Position.Alarms {
				for _, src := range N9MCanonical() {
					if alarmName == src.Name {
						t.Fatalf("%s emitted canonical alarm %s", tc.name, alarmName)
					}
				}
			}
		})
	}
}
