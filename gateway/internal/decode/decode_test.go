// The decoder is checked against reports assembled to the letter of JT/T 808 and T/JSATL12.
// Every case goes out as bytes and comes back through the parser, so the mapping is tested on the wire form.
package decode

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/jsatl"
)

var fixed = time.Date(2026, 9, 19, 12, 0, 0, 0, time.UTC)

// deviceClock is 20:00 on a GMT+8 device, which is the 12:00 UTC above.
var deviceClock = jt808.Time{Year: 26, Month: 9, Day: 19, Hour: 20}

func newDecoder() *Decoder {
	return &Decoder{Loc: time.FixedZone("GMT+8", 8*3600), Now: func() time.Time { return fixed }}
}

// report builds a 0x0200 body and reads it back, so every case is exercised through the
// wire format rather than through a struct the parser never saw.
func report(t testing.TB, alarm, status uint32, speed uint16, adds ...jt808.Addition) *jt808.Location {
	t.Helper()
	out := jt808.Location{
		Alarm: alarm, Status: status,
		Lat: 59329300, Lon: 18068600, Altitude: 120, Speed: speed, Heading: 90,
		Time: deviceClock, Additions: adds,
	}
	var got jt808.Location
	if err := got.Decode(out.AppendBody(nil)); err != nil {
		t.Fatalf("parse: %v", err)
	}
	return &got
}

func u32(v uint32) []byte { return []byte{byte(v >> 24), byte(v >> 16), byte(v >> 8), byte(v)} }

// alarm builds a T/JSATL12 extension the way a camera fills one in.
func alarm(ext, kind uint8, serial uint8, fill func(*jsatl.Alarm)) jt808.Addition {
	a := jsatl.Alarm{
		Ext: ext, ID: 42, Flag: jsatl.FlagStart, Type: kind, Level: jsatl.LevelMinor,
		Speed: 62, Altitude: 120, Lat: 59329300, Lon: 18068600, Time: deviceClock, Status: 0b11,
		Sign: jsatl.Sign{
			Terminal: [7]byte{'0', '0', '0', '0', '0', '0', '1'},
			Time:     deviceClock, Serial: serial, Count: 2,
		},
	}
	if fill != nil {
		fill(&a)
	}
	return jt808.Addition{ID: ext, Data: a.AppendData(nil)}
}

func TestLocationCarriesTheTrack(t *testing.T) {
	d := newDecoder()
	// Status bit 1 is the GNSS fix, bit 0 is ACC. 59.3293°N, 18.0686°E — Stockholm.
	m := report(t, 0, 0b11, 624,
		jt808.Addition{ID: jt808.AddMileage, Data: u32(1234567)},
		jt808.Addition{ID: jt808.AddRSSI, Data: []byte{0x1f}},
		jt808.Addition{ID: jt808.AddSatellites, Data: []byte{0x0b}})

	got := d.Location("869951030000001", m, 0).Position
	if got.Params["position.valid"] != true || got.Lat != 59.3293 || got.Lon != 18.0686 {
		t.Fatalf("coordinates: %+v", got)
	}
	if got.SpeedKmh != 62.4 {
		t.Fatalf("speed: %v", got.SpeedKmh)
	}
	// 20:00 on a GMT+8 device clock is 12:00 UTC — the zone is the difference between
	// a track that lines up with the clips and one that is eight hours out.
	if !got.OccurredAt.Equal(fixed) {
		t.Fatalf("clock: %s", got.OccurredAt)
	}
	if got.Params["vehicle.mileage"] != 123456.7 {
		t.Fatalf("odometer: %v", got.Params["vehicle.mileage"])
	}
	if got.Params["gsm.signal.level"] != uint8(31) || got.Satellites == nil || *got.Satellites != 11 {
		t.Fatalf("modem and gnss: %+v", got)
	}
	if _, twice := got.Params["position.satellites"]; twice {
		t.Fatal("the satellite count is a standard field, not a parameter beside it")
	}
	if got.Params["engine.ignition.status"] != true {
		t.Fatal("the status word said the ignition was on")
	}
}

func TestFatigueAlarmBecomesAnEvent(t *testing.T) {
	d := newDecoder()
	m := report(t, 0, 0b11, 624, alarm(jsatl.ExtDMS, jsatl.DMSFatigue, 7, func(a *jsatl.Alarm) {
		a.Level, a.Fatigue = jsatl.LevelSevere, 7
	}))

	res := d.Location("869951030000001", m, 0)
	if len(res.Events) != 1 {
		t.Fatalf("want one event, got %d", len(res.Events))
	}
	e := res.Events[0]
	if e.Type != "fatigue" {
		t.Fatalf("type: %s", e.Type)
	}
	// Fatigue is a four, a first-level alarm makes it a five.
	if e.Severity != 5 {
		t.Fatalf("severity: %d", e.Severity)
	}
	if e.Confidence != nil {
		t.Fatalf("the protocol carries no confidence, got %v", *e.Confidence)
	}
	if e.Detail["fatigueLevel"] != uint8(7) {
		t.Fatalf("detail: %+v", e.Detail)
	}
	// The alarm number is what 0x9208 asks the attachments by, and what ties them back.
	if e.AlarmNo != "0000001-20260919200000-07" {
		t.Fatalf("alarm number: %q", e.AlarmNo)
	}
	if e.Key != "869951030000001:"+e.AlarmNo {
		t.Fatalf("key: %q", e.Key)
	}
	if !e.OccurredAt.Equal(fixed) || !e.ReceivedAt.Equal(fixed) {
		t.Fatalf("clocks: %s %s", e.OccurredAt, e.ReceivedAt)
	}
	// Two files are waiting on the camera, so a 0x9208 has to go out.
	if len(res.Attach) != 1 || res.Attach[0].Count != 2 || res.Attach[0].AlarmNo != e.AlarmNo {
		t.Fatalf("attachment request: %+v", res.Attach)
	}
}

func TestAdasAndHarshDrivingMapOntoTheContract(t *testing.T) {
	cases := []struct {
		name     string
		add      jt808.Addition
		kind     string
		severity int
	}{
		{"forward collision", alarm(jsatl.ExtADAS, jsatl.ADASForwardCollision, 1, func(a *jsatl.Alarm) {
			a.FrontSpeed, a.Headway = 40, 8
		}), "forward_collision", 4},
		{"lane departure", alarm(jsatl.ExtADAS, jsatl.ADASLaneDeparture, 2, func(a *jsatl.Alarm) {
			a.Deviation = jsatl.DeviationLeft
		}), "lane_departure", 3},
		{"tailgating", alarm(jsatl.ExtADAS, jsatl.ADASTailgating, 3, func(a *jsatl.Alarm) {
			a.Level, a.FrontSpeed, a.Headway = jsatl.LevelSevere, 60, 5
		}), "tailgating", 4},
		{"phone", alarm(jsatl.ExtDMS, jsatl.DMSPhone, 4, nil), "phone_use", 3},
		{"blind spot", alarm(jsatl.ExtBSD, jsatl.BSDRearLeft, 5, func(a *jsatl.Alarm) {
			a.Level = 0
		}), "blind_spot", 3},
		{"harsh brake", alarm(jsatl.ExtHarsh, jsatl.HarshBrake, 6, func(a *jsatl.Alarm) {
			a.Level, a.Seconds, a.Threshold = 0, 3, 45
		}), "harsh_brake", 2},
	}
	d := newDecoder()
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			events := d.Location("dev", report(t, 0, 0b11, 624, c.add), 0).Events
			if len(events) != 1 {
				t.Fatalf("want one event, got %d", len(events))
			}
			if events[0].Type != c.kind || events[0].Severity != c.severity {
				t.Fatalf("got %s/%d, want %s/%d", events[0].Type, events[0].Severity, c.kind, c.severity)
			}
		})
	}
}

func TestUnnamedAlarmsKeepTheirCode(t *testing.T) {
	d := newDecoder()
	// 0x05 is "frequent lane change": a real alarm with no type of its own. It is still an event,
	// under the extension's generic type with the code beside it, so its files are asked for.
	for _, code := range []uint8{0x05, 0x06, 0x10} {
		m := report(t, 0, 0b11, 0, alarm(jsatl.ExtADAS, code, 1, nil))
		got := d.Location("dev", m, 0).Events
		if len(got) != 1 || got[0].Type != "road_alert" || got[0].Detail["code"] != int(code) {
			t.Fatalf("alarm 0x%02x: %+v", code, got)
		}
	}
	// The cab camera covered: a vendor code the cameras in the field send.
	if got := d.Location("dev", report(t, 0, 0b11, 0, alarm(jsatl.ExtDMS, 0x13, 1, nil)), 0).Events; len(got) != 1 || got[0].Type != "lens_blocked" {
		t.Fatalf("lens covered: %+v", got)
	}
	// Tyre pressure is read by the library and has no type here.
	if got := d.Location("dev", report(t, 0, 0b11, 0, alarm(jsatl.ExtTPMS, 0, 1, nil)), 0); len(got.Events) != 0 {
		t.Fatalf("tyre pressure produced %q", got.Events[0].Type)
	}
}

func TestAlarmEndMarkerDoesNotDoubleTheEvent(t *testing.T) {
	d := newDecoder()
	start := alarm(jsatl.ExtDMS, jsatl.DMSSmoking, 9, nil)
	end := alarm(jsatl.ExtDMS, jsatl.DMSSmoking, 9, func(a *jsatl.Alarm) { a.Flag = jsatl.FlagEnd })

	if got := d.Location("dev", report(t, 0, 0b11, 0, start), 0).Events; len(got) != 1 || got[0].Type != "smoking" {
		t.Fatalf("start: %+v", got)
	}
	if got := d.Location("dev", report(t, 0, 0b11, 0, end), 0).Events; len(got) != 0 {
		t.Fatalf("end marker raised %d events", len(got))
	}
}

func TestTwoAlarmsInOneReportAreTwoEvents(t *testing.T) {
	d := newDecoder()
	// A camera that sees the road and the cab can raise both at once, and the map-based
	// decoding this replaced would have kept only one of them.
	m := report(t, 0, 0b11, 624,
		alarm(jsatl.ExtADAS, jsatl.ADASTailgating, 1, nil),
		alarm(jsatl.ExtDMS, jsatl.DMSPhone, 2, nil))

	got := d.Location("dev", m, 0).Events
	if len(got) != 2 {
		t.Fatalf("want two events, got %d", len(got))
	}
	if got[0].Type != "tailgating" || got[1].Type != "phone_use" {
		t.Fatalf("events came out as %s and %s", got[0].Type, got[1].Type)
	}
	// Order is the device's, which is what makes the output reproducible.
	if got[0].AlarmNo == got[1].AlarmNo {
		t.Fatal("both events were filed under one alarm number")
	}
}

func TestHeldAlarmBitRaisesOneEvent(t *testing.T) {
	d := newDecoder()
	const sos = uint32(1)
	m := report(t, sos, 0b11, 0)

	first := d.Location("dev", m, 0)
	if len(first.Events) != 1 || first.Events[0].Type != "sos" || first.Events[0].Severity != 5 {
		t.Fatalf("first report: %+v", first.Events)
	}
	// The bit stays set while the driver holds the button; the queue must not fill up.
	if again := d.Location("dev", m, sos).Events; len(again) != 0 {
		t.Fatalf("held bit raised %d more events", len(again))
	}
	if first.Position.Alarms[0] != "emergency" {
		t.Fatalf("raw alarm names: %v", first.Position.Alarms)
	}
}

func TestObstructedLensIsAnEventAndHealth(t *testing.T) {
	d := newDecoder()
	// JT/T 1078: 0x14 fault word with the storage bit, 0x16 occlusion mask for channels 1 and 3.
	m := report(t, 0, 0b11, 0,
		jt808.Addition{ID: jt808.AddVideoFaults, Data: u32(1 << 2)},
		jt808.Addition{ID: jt808.AddObstructed, Data: u32(0b101)})

	res := d.Location("dev", m, 0)
	if len(res.Events) != 2 {
		t.Fatalf("want an event per covered channel, got %d", len(res.Events))
	}
	if *res.Events[0].Channel != 1 || *res.Events[1].Channel != 3 {
		t.Fatalf("channels: %+v", res.Events)
	}
	if res.Health == nil || res.Health.Obstructed == nil || !*res.Health.Obstructed {
		t.Fatalf("health: %+v", res.Health)
	}
	if res.Health.Sd == nil || *res.Health.Sd != "error" {
		t.Fatalf("sd card: %+v", res.Health)
	}
}

func TestACleanReportClearsTheCardAndTheChannels(t *testing.T) {
	d := newDecoder()
	// The same additions with nothing set: a replaced card and a reconnected cable must reach
	// the platform, or a fault once reported stays on the unit forever.
	m := report(t, 0, 0b11, 0,
		jt808.Addition{ID: jt808.AddVideoFaults, Data: u32(0)},
		jt808.Addition{ID: jt808.AddSignalLost, Data: u32(0)})

	h := d.Location("dev", m, 0).Health
	if h == nil || h.Sd == nil || *h.Sd != "ok" {
		t.Fatalf("sd card: %+v", h)
	}
	body, err := json.Marshal(h)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"lostChannels":[]`) {
		t.Fatalf("no channel lost must be sent as an empty list: %s", body)
	}
}

func TestOneFaultyWordIsNotOverruledByAClearOne(t *testing.T) {
	d := newDecoder()
	m := report(t, 0, 0b11, 0,
		jt808.Addition{ID: jt808.AddVideoFaults, Data: u32(1 << 2)},
		jt808.Addition{ID: jt808.AddStorageBad, Data: []byte{0, 0}})

	if h := d.Location("dev", m, 0).Health; h.Sd == nil || *h.Sd != "error" {
		t.Fatalf("sd card: %+v", h)
	}
}

func TestSilenceAboutTheCameraLeavesHealthAlone(t *testing.T) {
	d := newDecoder()
	// A device that says nothing about its lens must not flip the platform's stored value.
	if res := d.Location("dev", report(t, 0, 0b11, 0), 0); res.Health != nil {
		t.Fatalf("health invented from silence: %+v", res.Health)
	}
}

func TestAReportWithNoFixIsSentAsReportedAndMarked(t *testing.T) {
	d := newDecoder()
	// Bit 1 clear: the camera has power and an alarm but no satellites yet.
	res := d.Location("dev", report(t, 0, 0b01, 0, alarm(jsatl.ExtDMS, jsatl.DMSFatigue, 1, nil)), 0)
	if res.Position.Params["position.valid"] != false {
		t.Fatal("a report with no fix was marked valid")
	}
	// What the device wrote in the coordinates still travels: the platform decides.
	if res.Position.Lat != 59.3293 || res.Position.Lon != 18.0686 {
		t.Fatalf("the reported coordinates were dropped: %+v", res.Position)
	}
	if res.Events[0].Lat != nil || res.Events[0].Lon != nil {
		t.Fatalf("an event without a fix carried coordinates: %v %v", res.Events[0].Lat, res.Events[0].Lon)
	}
}

func TestAnAdditionNobodyClaimsIsHandedOnWithItsBytes(t *testing.T) {
	d := newDecoder()
	type note struct {
		id   uint8
		data []byte
		from string
	}
	var notes []note
	d.Unknown = func(id uint8, data []byte, f Frame) {
		notes = append(notes, note{id, data, f.Ident})
	}

	// 0xe5 is nobody's: not JT/T 808's telemetry, not T/JSATL12's alarms, and no dialect
	// is loaded. Today it is dropped; the point of the hook is that it is dropped loudly.
	res := d.Location("dev", report(t, 0, 0b11, 0,
		jt808.Addition{ID: jt808.AddMileage, Data: u32(1234)},
		jt808.Addition{ID: 0xe5, Data: []byte{0x01, 0x02, 0x03}}), 0)

	if len(notes) != 1 {
		t.Fatalf("want one unclaimed addition, got %d", len(notes))
	}
	if notes[0].id != 0xe5 || string(notes[0].data) != "\x01\x02\x03" || notes[0].from != "dev" {
		t.Fatalf("the bytes did not survive: %+v", notes[0])
	}
	// And the report itself is still read: one unknown field does not cost the position.
	if res.Position.Params["vehicle.mileage"] != 123.4 {
		t.Fatalf("the rest of the report was lost: %+v", res.Position)
	}
}

func TestEveryAdditionReachesTheParams(t *testing.T) {
	l := report(t, 0, 0x3, 500,
		jt808.Addition{ID: jt808.AddMileage, Data: u32(12345)},
		jt808.Addition{ID: jt808.AddFuel, Data: []byte{0x01, 0xf4}},
		jt808.Addition{ID: jt808.AddAnalog, Data: []byte{0x00, 0x02, 0x00, 0x01}},
		jt808.Addition{ID: jt808.AddRSSI, Data: []byte{0x1f, 0x00}}, // wrong length: kept as hex
		jt808.Addition{ID: 0xe1, Data: []byte{0xab, 0xcd}},
	)
	p := newDecoder().Location("x", l, 0).Position
	if p.Kind != "live" {
		t.Fatalf("kind = %q", p.Kind)
	}
	want := map[string]any{
		"alarm.bitmask": uint32(0), "status.bitmask": uint32(3),
		"vehicle.mileage": 1234.5, "fuel.volume": 50.0,
		"ain.0": uint16(1), "ain.1": uint16(2),
		"jt808.0x30": "1f00", "jt808.0xe1": "abcd",
		// The status word read as flags beside it.
		"engine.ignition.status": true, "position.valid": true, "door.lock.status": false,
	}
	if len(p.Params) != len(want) {
		t.Fatalf("params = %v", p.Params)
	}
	for k, v := range want {
		if p.Params[k] != v {
			t.Errorf("%s = %#v, want %#v", k, p.Params[k], v)
		}
	}
}
