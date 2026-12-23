// The Howen status and alarm readers on the one captured status frame any source prints, and on
// alarms built to the envelope that frame's document describes.
package decode

import (
	"encoding/binary"
	"encoding/json"
	"math"
	"os"
	"testing"
	"time"

	"github.com/assettrackhq/howen"
)

func howenCapture(t *testing.T, loc *time.Location) *howen.Status {
	t.Helper()
	raw, err := os.ReadFile("testdata/howen/status-0x1041.bin")
	if err != nil {
		t.Fatal(err)
	}
	f, _, err := howen.ParseFrame(raw)
	if err != nil {
		t.Fatal(err)
	}
	st, err := howen.ParseStatus(f.Payload, loc)
	if err != nil {
		t.Fatal(err)
	}
	return st
}

// howenAlarmPayload builds what ParseAlarm reads: a counted session, a 32-bit JSON length and
// the JSON.
func howenAlarmPayload(session, body string) []byte {
	out := append([]byte{byte(len(session))}, session...)
	out = binary.LittleEndian.AppendUint32(out, uint32(len(body)))
	return append(out, body...)
}

func TestHowenStatusCapture(t *testing.T) {
	d := newDecoder()
	pos, health, f := d.HowenStatus("28081102", howenCapture(t, d.Loc))
	if pos == nil {
		t.Fatal("no position from a frame with a location block")
	}
	// The recorder's clock reads 11:03:26 in the decoder's GMT+8.
	if want := time.Date(2018, 9, 14, 3, 3, 26, 0, time.UTC); !pos.OccurredAt.Equal(want) {
		t.Errorf("position time is %s, want %s", pos.OccurredAt, want)
	}
	if pos.Lat < 22.56 || pos.Lat > 22.57 || pos.Lon < 113.93 || pos.Lon > 113.94 {
		t.Errorf("position is %v,%v, want Shenzhen", pos.Lat, pos.Lon)
	}
	if pos.SpeedKmh != 38.4 || pos.Satellites == nil || *pos.Satellites != 8 {
		t.Errorf("speed %v satellites %v, want 38.4 and 8", pos.SpeedKmh, pos.Satellites)
	}
	p := pos.Params
	if p["position.valid"] != true || p["howen.basic.acc"] != true {
		t.Errorf("fix and ignition are %v %v, want both true", p["position.valid"], p["howen.basic.acc"])
	}
	if p["howen.basic.doors"] == uint8(0) {
		t.Error("the right front door is open in the capture, the bitmask says none")
	}
	// The capture's network block reads 0, which is no reading, and it has no statistics block.
	for _, name := range []string{"howen.network.signal", "howen.statistics.total"} {
		if _, ok := p[name]; ok {
			t.Errorf("%s is set from a frame that did not carry it", name)
		}
	}
	if health == nil || health.Sd == nil || *health.Sd != "ok" {
		t.Errorf("health is %+v, want the recording disk read as ok", health)
	}
	if f.Lat != pos.Lat {
		t.Errorf("the frame an alarm is placed at is %+v, want the position", f)
	}
}

func TestHowenAlarmTypes(t *testing.T) {
	d := newDecoder()
	last := Frame{Ident: "28081102"}
	cases := []struct {
		body, kind string
		ok         bool
	}{
		{`{"st":"2018-09-14 11:03:30","ec":"30_33","det":{"ch":"1","vt":"80.5","tt":"80"}}`, "fatigue", true},
		{`{"st":"2018-09-14 11:03:30","ec":"7","det":{"vt":"96","tt":"90"}}`, "overspeed", true},
		{`{"st":"2018-09-14 11:03:30","ec":"4_1"}`, "sos", true},
		{`{"st":"2018-09-14 11:03:30","ec":"4_0"}`, "", false},
		{`{"st":"2018-09-14 11:03:30","ec":"30_200"}`, "", false},
		{`{"st":"2018-09-14 11:03:30","et":"2018-09-14 11:04:02","ec":"7"}`, "", false},
	}
	for _, c := range cases {
		a, err := howen.ParseAlarm(howenAlarmPayload("s", c.body))
		if err != nil {
			t.Fatalf("%s: %v", c.body, err)
		}
		e, ok := d.HowenAlarm(last, a)
		if ok != c.ok || e.Type != c.kind {
			t.Errorf("%s: got %q %v, want %q %v", c.body, e.Type, ok, c.kind, c.ok)
		}
	}
}

func TestHowenAlarmEvent(t *testing.T) {
	d := newDecoder()
	lat, lon := 22.5, 113.9
	body := `{"st":"2018-09-14 11:03:30","ec":"30_33","det":{"ch":"1","vt":"80.5","tt":"80"}}`
	a, err := howen.ParseAlarm(howenAlarmPayload("s", body))
	if err != nil {
		t.Fatal(err)
	}
	e, ok := d.HowenAlarm(Frame{Ident: "28081102", Lat: lat, Lon: lon, Fix: true}, a)
	if !ok {
		t.Fatal("a driver fatigue alarm was not read")
	}
	if want := time.Date(2018, 9, 14, 3, 3, 30, 0, time.UTC); !e.OccurredAt.Equal(want) {
		t.Errorf("alarm time is %s, want the start, %s", e.OccurredAt, want)
	}
	if e.Lat == nil || *e.Lat != lat || e.Channel == nil || *e.Channel != 1 {
		t.Errorf("event is at %v on channel %v, want the last position and channel 1", e.Lat, e.Channel)
	}
	if e.Detail["value"] != 80.5 || e.Detail["threshold"] != 80.0 {
		t.Errorf("detail is %v", e.Detail)
	}
	again, _ := d.HowenAlarm(Frame{Ident: "28081102"}, a)
	if again.Key != e.Key {
		t.Errorf("the same alarm twice has keys %q and %q", e.Key, again.Key)
	}
}

func TestHowenAlarmOutOfRangeClockFallsBackToNow(t *testing.T) {
	d := newDecoder()
	a, err := howen.ParseAlarm(howenAlarmPayload("s", `{"st":"9223372036854775807","ec":"5"}`))
	if err != nil {
		t.Fatal(err)
	}
	e, ok := d.HowenAlarm(Frame{Ident: "28081102"}, a)
	if !ok {
		t.Fatal("alarm not read")
	}
	if !e.OccurredAt.Equal(fixed) {
		t.Fatalf("occurred at %v, want %v", e.OccurredAt, fixed)
	}
	if _, err := json.Marshal(e); err != nil {
		t.Fatalf("event does not encode: %v", err)
	}
}

func TestHowenAlarmDropsNonFiniteDetail(t *testing.T) {
	d := newDecoder()
	value, threshold := howen.Float64(math.NaN()), howen.Float64(math.Inf(1))
	a := &howen.Alarm{
		Event:  howen.Event{Code: howen.EventEmergency},
		Detail: howen.Detail{Value: &value, Threshold: &threshold},
	}
	e, ok := d.HowenAlarm(Frame{Ident: "28081102"}, a)
	if !ok {
		t.Fatal("alarm not read")
	}
	for _, key := range []string{"value", "threshold"} {
		if v, present := e.Detail[key]; present {
			t.Errorf("detail[%s] = %#v, want absent", key, v)
		}
	}
	if _, err := json.Marshal(e); err != nil {
		t.Fatalf("event does not encode: %v", err)
	}
}

// Video blind and the driver camera's own code for a covered lens are one event type.
func TestHowenCoveredLensIsOneType(t *testing.T) {
	for _, e := range []howen.Event{{Code: howen.EventVideoBlind}, {Code: howen.EventDriving, Sub: 67}} {
		if kind, ok := howenType(e); !ok || kind != "lens_blocked" {
			t.Errorf("%s is %q, want lens_blocked", e, kind)
		}
	}
}
