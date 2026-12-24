// The N9M readers on the AD Plus 2.0 samples: the JSON and binary positions, the partial
// telemetry fields carried under standard parameter names, and the alarm event.
package decode

import (
	"bytes"
	"encoding/hex"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"
	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/contract"
)

func n9mSample(t *testing.T, name string) *n9m.Message {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "testdata", "n9m", name))
	if err != nil {
		t.Fatal(err)
	}
	m, err := n9m.Parse(bytes.TrimSpace(raw))
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func TestN9MConnectHealth(t *testing.T) {
	d := newDecoder()
	info, err := n9mSample(t, "connect.json").ConnectInfo()
	if err != nil {
		t.Fatal(err)
	}
	if info.DSNO != "00D2000001" || info.Firmware != "1.0.6" {
		t.Fatalf("connect: %+v", info)
	}
	h := d.N9MHealth(info)
	if h.VideoChannels == nil || *h.VideoChannels != 4 {
		t.Fatalf("video channels: %+v", h)
	}
}

func TestN9MIOPosition(t *testing.T) {
	d := newDecoder()
	m := n9mSample(t, "io-status.json")
	st, err := m.IOStatus(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	pos, f := d.N9MPosition("00D2000001", st.Position, st.Ignition)
	if pos.Lat != -33.868820 || pos.Lon != 151.209290 {
		t.Fatalf("coordinates: %+v", pos)
	}
	if pos.HeadingDeg != 99 || pos.AltitudeM != 1209 || pos.SpeedKmh != 0 {
		t.Fatalf("heading, altitude, speed: %+v", pos)
	}
	if want := time.Date(2026, 12, 19, 9, 34, 20, 0, time.UTC); !pos.OccurredAt.Equal(want) {
		t.Fatalf("time %s, want %s", pos.OccurredAt, want)
	}
	if pos.Params["position.valid"] != true || pos.Params["engine.ignition.status"] != true {
		t.Fatalf("params: %+v", pos.Params)
	}
	if len(pos.Params) != 2 {
		t.Fatalf("unmapped values kept: %+v", pos.Params)
	}
	if !f.Fix || f.Lat != pos.Lat || f.Lon != pos.Lon {
		t.Fatalf("frame: %+v", f)
	}
}

func TestN9MPositionSpeedHundredths(t *testing.T) {
	d := newDecoder()
	raw := `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":1},"P":{"C":0,"H":0,"J":"151.209290","S":1400,"T":"20261219173420","V":0,"W":"-33.868820"}}}`
	m, err := n9m.Parse([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	st, err := m.IOStatus(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	pos, f := d.N9MPosition("00D2000001", st.Position, st.Ignition)
	if pos.SpeedKmh != 14 || f.SpeedKmh != 14 {
		t.Fatalf("speed: pos %v, frame %v", pos.SpeedKmh, f.SpeedKmh)
	}
}

func TestN9MInputsMapping(t *testing.T) {
	d := newDecoder()
	m := n9mSample(t, "io-status-info.json")
	st, err := m.IOStatus(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	if st.Position != nil {
		t.Fatalf("UPDATEIOSTATUSINFO carried a position: %+v", st.Position)
	}
	got := d.N9MInputs(st.Inputs)
	want := map[string]any{"din.1": 1, "din.2": 1, "din.3": 0}
	if len(got) != len(want) {
		t.Fatalf("inputs: %+v", got)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %#v, want %#v", k, got[k], v)
		}
	}

	raw := `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUSINFO","PARAMETER":{"ACC":{"A":1},"P":{"C":9940,"H":1209,"J":"151.209290","S":0,"T":"20261219173420","V":0,"W":"-33.868820"},"IO":[{"NAME":"Sensor1","NSER":"S1","S":1,"SNO":1,"U":19}]}}`
	pm, err := n9m.Parse([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	pst, err := pm.IOStatus(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	pos, _ := d.N9MPosition("00D2000001", pst.Position, pst.Ignition, pst.Inputs)
	if pos.Params["din.1"] != 1 || pos.Params["position.valid"] != true || pos.Params["engine.ignition.status"] != true {
		t.Fatalf("position inputs: %+v", pos.Params)
	}
	if len(pos.Params) != 3 {
		t.Fatalf("unmapped input fields kept: %+v", pos.Params)
	}
}

func TestN9MModemMapping(t *testing.T) {
	d := newDecoder()
	modem, err := n9mSample(t, "dev-info-change-wlm.json").Modem()
	if err != nil {
		t.Fatal(err)
	}
	if modem == nil || !modem.Online() {
		t.Fatalf("modem: %+v", modem)
	}
	got := d.N9MModem(modem)
	want := map[string]any{
		"gsm.signal.level": 4,
		"gsm.sim.iccid":    "8900000000000000001F",
		"device.imei":      "860000000000001",
		"gsm.sim.imsi":     "001010000000001",
	}
	if len(got) != len(want) {
		t.Fatalf("modem params: %+v", got)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %#v, want %#v", k, got[k], v)
		}
	}

	down, err := n9mSample(t, "dev-info-change-wlm-down.json").Modem()
	if err != nil {
		t.Fatal(err)
	}
	if down == nil || down.Online() {
		t.Fatalf("offline modem: %+v", down)
	}
	if params := d.N9MModem(down); len(params) != 0 {
		t.Fatalf("an offline modem stored params: %+v", params)
	}

	none, err := n9mSample(t, "dev-info-change.json").Modem()
	if err != nil {
		t.Fatal(err)
	}
	if none != nil {
		t.Fatalf("a non-WLM report decoded a modem: %+v", none)
	}
}

func TestN9MBinaryPosition(t *testing.T) {
	d := newDecoder()
	raw, err := os.ReadFile(filepath.Join("..", "..", "testdata", "n9m", "position-binary.hex"))
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(lines) == 0 {
		t.Fatal("no binary samples")
	}
	for i, line := range lines {
		fields := strings.Fields(line)
		if len(fields) != 2 {
			t.Fatalf("sample %d: %q", i, line)
		}
		payload, err := hex.DecodeString(fields[0] + fields[1])
		if err != nil {
			t.Fatalf("sample %d: %v", i, err)
		}
		// The first 12 bytes are the frame header; the position is the 40 bytes after them.
		p, err := n9m.DecodeBinaryPosition(payload[n9m.HeaderLen:], d.LocOf("00D2000001"))
		if err != nil {
			t.Fatalf("sample %d: %v", i, err)
		}
		pos, f := d.N9MBinaryPosition("00D2000001", p)
		if pos.HeadingDeg != 99 || pos.AltitudeM != 1209 || pos.SpeedKmh != 0 {
			t.Fatalf("sample %d: %+v", i, pos)
		}
		if pos.Params["position.valid"] != true || len(pos.Params) != 1 {
			t.Fatalf("sample %d params: %+v", i, pos.Params)
		}
		if i == 0 {
			if pos.Lat != -33.868820 || pos.Lon != 151.209290 {
				t.Fatalf("sample 0 coordinates: %+v", pos)
			}
			if want := time.Date(2026, 12, 19, 9, 33, 49, 0, time.UTC); !pos.OccurredAt.Equal(want) {
				t.Fatalf("sample 0 time %s, want %s", pos.OccurredAt, want)
			}
		}
		if !f.Fix {
			t.Fatalf("sample %d: binary position frame is not a fix", i)
		}
	}

	zero := make([]byte, n9m.BinaryPayloadLen)
	copy(zero[24:38], "20261219173349")
	zp, err := n9m.DecodeBinaryPosition(zero, d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	pos, f := d.N9MBinaryPosition("00D2000001", zp)
	if pos.Params["position.valid"] != false || f.Fix {
		t.Fatalf("a 0,0 binary frame became a fix: %+v %+v", pos, f)
	}
}

func TestN9MBinaryPositionSpeedHundredths(t *testing.T) {
	d := newDecoder()
	p := &n9m.BinaryPosition{
		Time:      time.Date(2026, 12, 19, 9, 33, 49, 0, time.UTC),
		Latitude:  -33.868820,
		Longitude: 151.209290,
		Speed:     1400,
		Heading:   9940,
		Altitude:  1209,
	}
	pos, f := d.N9MBinaryPosition("00D2000001", p)
	if pos.SpeedKmh != 14 || f.SpeedKmh != 14 {
		t.Fatalf("speed: pos %v, frame %v", pos.SpeedKmh, f.SpeedKmh)
	}
}

func TestN9MTelemetryMapping(t *testing.T) {
	d := newDecoder()
	params, satellites, err := d.N9MTelemetry(n9mSample(t, "telemetry-02.json"))
	if err != nil {
		t.Fatal(err)
	}
	if satellites == nil || *satellites != 0 {
		t.Fatalf("satellites: %v", satellites)
	}
	want := map[string]any{
		"engine.ignition.status":       true,
		"power.off.reason":             12,
		"external.powersource.voltage": float64(1240),
		"device.temperature":           float64(3700),
		"gsm.signal.level":             0,
		"wifi.signal.level":            0,
		"gnss.antenna.status":          3,
		"gnss.status":                  1,
		"video.channel.bitmask":        15,
		"camera.status":                12,
	}
	if len(params) != len(want) {
		t.Fatalf("params: %+v", params)
	}
	for k, v := range want {
		if params[k] != v {
			t.Errorf("%s = %#v, want %#v", k, params[k], v)
		}
	}

	params, satellites, err = d.N9MTelemetry(n9mSample(t, "telemetry-05.json"))
	if err != nil {
		t.Fatal(err)
	}
	if satellites != nil {
		t.Fatalf("PLANNET was absent, got %v", *satellites)
	}
	if params["storage.media.free.size.1"] != int64(57646514176) ||
		params["storage.media.total.size.1"] != int64(63149441024) ||
		params["storage.media.free.size.2"] != int64(57713623040) ||
		params["storage.media.total.size.2"] != int64(63149441024) {
		t.Fatalf("storage: %+v", params)
	}
	if _, ok := params["gsm.signal.level"]; ok {
		t.Fatalf("STRENGTH was absent: %+v", params)
	}

	// A report carrying only POWERINFO.ACCSTATUS keeps just that field, not the zeroes of
	// blocks and keys the device did not send.
	params, satellites, err = d.N9MTelemetry(n9mSample(t, "telemetry-01.json"))
	if err != nil {
		t.Fatal(err)
	}
	if len(params) != 1 || params["engine.ignition.status"] != false || satellites != nil {
		t.Fatalf("partial telemetry: %+v, %v", params, satellites)
	}

	params, _, err = d.N9MTelemetry(n9mSample(t, "telemetry-03.json"))
	if err != nil || params["fault.code"] != 1 {
		t.Fatalf("fault: %+v, %v", params, err)
	}

	raw, err := n9m.Parse([]byte(`{"TASKID":"t","STORAGE":[{"NO":15,"FREESIZE":3,"TOTALSIZE":4},{"NO":16,"FREESIZE":5,"TOTALSIZE":6}]}`))
	if err != nil {
		t.Fatal(err)
	}
	params, _, err = d.N9MTelemetry(raw)
	if err != nil {
		t.Fatal(err)
	}
	if params["storage.media.free.size.16"] != int64(3) || params["storage.media.total.size.16"] != int64(4) {
		t.Fatalf("slot 15: %+v", params)
	}
	if len(params) != 2 {
		t.Fatalf("slots with NO outside 0..15 were kept: %+v", params)
	}
}

func TestN9MTelemetrySIMFields(t *testing.T) {
	d := newDecoder()
	raw := `{"TASKID":"t","COMMUNICATION":[{"STRENGTH":4,"ICCID":"8986001","IMSI":"00101","IMEI":"8600001"}]}`
	m, err := n9m.Parse([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	params, _, err := d.N9MTelemetry(m)
	if err != nil {
		t.Fatal(err)
	}
	if params["gsm.signal.level"] != 4 || params["gsm.sim.iccid"] != "8986001" ||
		params["gsm.sim.imsi"] != "00101" || params["device.imei"] != "8600001" {
		t.Fatalf("sim: %+v", params)
	}
}

func TestN9MAlarmEvent(t *testing.T) {
	d := newDecoder()
	m := n9mSample(t, "alarm-1.json")
	a, err := m.Alarm(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	last := Frame{Ident: "00D2000001", Lat: -33.9, Lon: 151.2, SpeedKmh: 7, Fix: true}
	e, ok := d.N9MAlarm(last, a)
	if !ok {
		t.Fatal("alarm 105 was not read")
	}
	if e.Type != "device_fault" || e.Source != "n9m/105" {
		t.Fatalf("event: %+v", e)
	}
	if want := time.Date(2025, 2, 18, 9, 16, 50, 0, time.UTC); !e.OccurredAt.Equal(want) {
		t.Fatalf("alarm time %s, want %s", e.OccurredAt, want)
	}
	if e.Key != "00D2000001:n9m:3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b" {
		t.Fatalf("key: %q", e.Key)
	}
	if e.Lat == nil || *e.Lat != last.Lat || *e.Lon != last.Lon || *e.SpeedKmh != last.SpeedKmh {
		t.Fatalf("an invalid alarm position did not use the last frame: %+v", e)
	}
	again, ok := d.N9MAlarm(last, a)
	if !ok {
		t.Fatal("the same alarm start did not read again")
	}
	if again.Key != e.Key {
		t.Fatalf("resend keys %q and %q", e.Key, again.Key)
	}

	end, err := n9mSample(t, "alarm-2.json").Alarm(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := d.N9MAlarm(last, end); ok {
		t.Fatal("alarm end became an event")
	}

	raw := bytes.ReplaceAll(m.Raw(), []byte(`"ALARMTYPE":105`), []byte(`"ALARMTYPE":999`))
	unknown, err := n9m.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	ua, err := unknown.Alarm(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := d.N9MAlarm(last, ua); ok {
		t.Fatal("an unmapped alarm type became an event")
	}
}

func TestN9MAlarmPositionSpeedHundredths(t *testing.T) {
	d := newDecoder()
	raw := `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Truck GPS Alarm","ALARMTYPE":105,"CMDNO":248774657,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","P":{"C":0,"H":0,"J":"151.209290","S":5500,"T":"20250218091650","V":0,"W":"-33.868820"},"SER":"GPS_ALARM"},"SESSION":"s1"}`
	m, err := n9m.Parse([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	a, err := m.Alarm(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	last := Frame{Ident: "00D2000001", Fix: true, Lat: -33.9, Lon: 151.2, SpeedKmh: 7}
	e, ok := d.N9MAlarm(last, a)
	if !ok {
		t.Fatal("an alarm with a valid position was not read")
	}
	if e.SpeedKmh == nil || *e.SpeedKmh != 55 {
		t.Fatalf("alarm speed: %v", e.SpeedKmh)
	}
}

func TestN9MAlarmWithoutPositionReadsCurrentTimeAsUTC(t *testing.T) {
	d := &Decoder{Loc: time.FixedZone("GMT-5", -5*3600), Now: func() time.Time { return fixed }}
	raw := `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Truck GPS Alarm","ALARMTYPE":105,"CMDNO":248774657,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","SER":"GPS_ALARM"},"SESSION":"s1"}`
	m, err := n9m.Parse([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	a, err := m.Alarm(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	last := Frame{Ident: "00D2000001", Fix: true, Lat: -33.9, Lon: 151.2, SpeedKmh: 7}
	e, ok := d.N9MAlarm(last, a)
	if !ok {
		t.Fatal("an alarm without a position was not read")
	}
	if want := time.Date(2025, 2, 18, 9, 16, 45, 0, time.UTC); !e.OccurredAt.Equal(want) {
		t.Fatalf("alarm time %s, want %s", e.OccurredAt, want)
	}
}

func n9mAlarmFromJSON(t *testing.T, d *Decoder, raw string) *n9m.Alarm {
	t.Helper()
	m, err := n9m.Parse([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	a, err := m.Alarm(d.LocOf("00D2000001"))
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func n9mAlarmParamsJSON(typ, cmdType int, extra string) string {
	extras := ""
	if extra != "" {
		extras = "," + extra
	}
	return `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Synthetic","SER":"TEST","ALARMTYPE":` +
		strconv.Itoa(typ) + `,"CMDNO":1,"CMDTYPE":` + strconv.Itoa(cmdType) +
		`,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"` + extras + `},"SESSION":"s1"}`
}

func TestN9MAlarmTableNamesAreStandard(t *testing.T) {
	// The standard parameter dictionary names emitted by the N9M alarm table. Kept here
	// rather than loaded from a file so the test needs nothing outside the repository.
	standard := map[string]bool{
		"acc.alarm":                         true,
		"accelerometer.alarm.enum":          true,
		"accelerometer.alarm.event":         true,
		"adas.blindspot.event":              true,
		"adas.collision.warning.event":      true,
		"adas.distance.event":               true,
		"adas.lane.departure.event":         true,
		"adas.pedestrian.event":             true,
		"adas.traffic.sign.violation.event": true,
		"alarm.event":                       true,
		"crash.event":                       true,
		"dsm.distraction.event":             true,
		"dsm.driver.abnormal.event":         true,
		"dsm.driver.glasses.event":          true,
		"dsm.driver.hands.event":            true,
		"dsm.driver.missing.event":          true,
		"dsm.driver.phone.event":            true,
		"dsm.fatigue.event":                 true,
		"dsm.seatbelt.event":                true,
		"dsm.smoking.event":                 true,
		"dsm.yawning.event":                 true,
		"emergency.alarm":                   true,
		"external.alarm.status":             true,
		"fatigue.driving.alarm":             true,
		"fuel.alarm":                        true,
		"geofence.alarm":                    true,
		"gnss.antenna.disconnected.alarm":   true,
		"gnss.failure.alarm":                true,
		"harsh.acceleration.event":          true,
		"harsh.braking.event":               true,
		"harsh.turn.left.event":             true,
		"harsh.turn.right.event":            true,
		"illegal.ignition.alarm":            true,
		"low.voltage.alarm":                 true,
		"motion.alarm":                      true,
		"overspeeding.event":                true,
		"overtime.parking.alarm":            true,
		"rollover.event":                    true,
		"shutdown.alarm":                    true,
		"speed.alarm.status":                true,
		"storage.error.code":                true,
		"storage.media.malfunction":         true,
		"temperature.alarm":                 true,
		"video.blind.alarm":                 true,
		"video.loss.alarm":                  true,
	}
	if len(n9mAlarmNames) == 0 {
		t.Fatal("the alarm table is empty")
	}
	for key, name := range n9mAlarmNames {
		if !standard[name] {
			t.Errorf("alarm %d/%d maps to non-standard name %q", key.code, key.sub, name)
		}
	}
	for code, e := range n9mAlarmExtraBooleans {
		for v, name := range e.names {
			if !standard[name] {
				t.Errorf("alarm %d extra %s %d maps to non-standard name %q", code, e.key, v, name)
			}
		}
	}
	for code, e := range n9mAlarmExtraNumbers {
		if !standard[e.name] {
			t.Errorf("alarm %d extra %s maps to non-standard name %q", code, e.key, e.name)
		}
	}
}

func TestN9MAlarmParamsStartEndAndUnknown(t *testing.T) {
	d := newDecoder()
	raw := func(cmd int, extra string) string {
		return `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Video Loss","SER":"VL","ALARMTYPE":0,"CMDNO":1,"CMDTYPE":` +
			string(rune('0'+cmd)) + `,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"` + extra + `},"SESSION":"s1"}`
	}
	start := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, raw(1, "")))
	if start["alarm.type"] != 0 || start["event.uuid"] != "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b" ||
		start["alarm.state.enum"] != 1 || start["video.loss.alarm"] != true {
		t.Fatalf("start params: %+v", start)
	}
	end := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, raw(0, "")))
	if end["event.uuid"] != start["event.uuid"] || end["alarm.state.enum"] != 0 || end["video.loss.alarm"] != false {
		t.Fatalf("end params: %+v", end)
	}

	unknown := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Custom","SER":"X","ALARMTYPE":999,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"},"SESSION":"s1"}`)
	got := d.N9MAlarmParams(unknown)
	if len(got) != 4 || got["alarm.type"] != 999 || got["event.uuid"] != "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b" ||
		got["alarm.state.enum"] != 1 || got["alarm.event"] != true {
		t.Fatalf("unknown params: %+v", got)
	}
	if d.N9MAlarmKnown(unknown) {
		t.Fatal("unknown alarm reported as known")
	}
	unknownEnd := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Custom","SER":"X","ALARMTYPE":999,"CMDNO":1,"CMDTYPE":0,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"},"SESSION":"s1"}`)
	if gotEnd := d.N9MAlarmParams(unknownEnd); len(gotEnd) != 4 || gotEnd["alarm.state.enum"] != 0 || gotEnd["alarm.event"] != false {
		t.Fatalf("unknown end params: %+v", gotEnd)
	}
}

func TestN9MAlarmParamsDSMSubtype(t *testing.T) {
	d := newDecoder()
	a := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"DSM","SER":"DSM","ALARMTYPE":56,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","ST":3},"SESSION":"s1"}`)
	got := d.N9MAlarmParams(a)
	if got["alarm.type"] != 56 || got["alarm.subtype"] != 3 || got["dsm.driver.phone.event"] != true {
		t.Fatalf("DSM params: %+v", got)
	}
	if !d.N9MAlarmKnown(a) {
		t.Fatal("DSM subtype not reported as known")
	}

	pt := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"DSM","SER":"DSM","ALARMTYPE":56,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","ST":17},"SESSION":"s1"}`)
	got = d.N9MAlarmParams(pt)
	if got["alarm.subtype"] != 17 || got["dsm.seatbelt.event"] != true {
		t.Fatalf("seatbelt params: %+v", got)
	}

	pre := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"DSM","SER":"DSM","ALARMTYPE":56,"CMDNO":1,"CMDTYPE":2,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","ST":3},"SESSION":"s1"}`)
	got = d.N9MAlarmParams(pre)
	if got["alarm.type"] != 56 || got["alarm.subtype"] != 3 || got["alarm.state.enum"] != 2 || got["event.uuid"] != "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b" {
		t.Fatalf("pre-alarm params: %+v", got)
	}
	if _, ok := got["dsm.driver.phone.event"]; ok {
		t.Fatalf("pre-alarm wrote a boolean: %+v", got)
	}
}

func TestN9MAlarmParamsExtras(t *testing.T) {
	d := newDecoder()
	a := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"G-sensor","SER":"GS","ALARMTYPE":124,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","ACC_X":1.25,"ACC_Y":-0.5,"ACC_Z":1,"LOWER":9,"acc_x":4},"SESSION":"s1"}`)
	got := d.N9MAlarmParams(a)
	if got["accelerometer.alarm.event"] != true {
		t.Fatalf("extras: %+v", got)
	}
	if got["x.acceleration"] != 1.25 || got["y.acceleration"] != -0.5 || got["z.acceleration"] != float64(1) {
		t.Fatalf("accelerations: %+v", got)
	}
	if _, ok := got["alarm.subtype"]; ok {
		t.Fatalf("an alarm without ST got a subtype: %+v", got)
	}

	lower := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"G-sensor","SER":"GS","ALARMTYPE":124,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","acc_x":4},"SESSION":"s1"}`)
	got = d.N9MAlarmParams(lower)
	if _, ok := got["x.acceleration"]; ok {
		t.Fatalf("a lower-case extra was read: %+v", got)
	}
}

func TestN9MAlarmEveryCodeGivesABoolean(t *testing.T) {
	d := newDecoder()
	codes := make([]int, 0, 62)
	for code := 0; code <= 57; code++ {
		codes = append(codes, code)
	}
	codes = append(codes, 96, 105, 124)
	for _, code := range codes {
		start := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 1, "")))
		names := map[string]bool{}
		for name, v := range start {
			if b, ok := v.(bool); ok && b {
				names[name] = true
			}
		}
		if len(names) == 0 {
			t.Errorf("code %d on start has no true boolean: %+v", code, start)
			continue
		}
		end := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 0, "")))
		for name := range names {
			if v, ok := end[name]; !ok || v != false {
				t.Errorf("code %d end: %s = %v (present %v), want false", code, name, v, ok)
			}
		}
		pre := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 2, "")))
		for name, v := range pre {
			if _, ok := v.(bool); ok {
				t.Errorf("code %d CMDTYPE 2 wrote boolean %s = %v", code, name, v)
			}
		}
	}
}

func TestN9MAlarmParamsMissingAndUnlistedDSMSubtype(t *testing.T) {
	d := newDecoder()
	for _, extra := range []string{"", `"ST":13`} {
		a := n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(56, 1, extra))
		if d.N9MAlarmKnown(a) {
			t.Fatalf("%q: alarm reported as known", extra)
		}
		got := d.N9MAlarmParams(a)
		if got["alarm.event"] != true {
			t.Fatalf("%q: params: %+v", extra, got)
		}
		for name, v := range got {
			if _, ok := v.(bool); ok && name != "alarm.event" {
				t.Errorf("%q: unexpected boolean %s = %v", extra, name, v)
			}
		}
		if extra != "" && got["alarm.subtype"] != 13 {
			t.Fatalf("%q: subtype: %+v", extra, got)
		}
		if extra == "" {
			if _, ok := got["alarm.subtype"]; ok {
				t.Fatalf("missing ST got a subtype: %+v", got)
			}
			if _, ok := got["dsm.driver.phone.event"]; ok {
				t.Fatalf("missing ST raised a DSM boolean: %+v", got)
			}
		}
		end := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(56, 0, extra)))
		if end["alarm.event"] != false {
			t.Fatalf("%q: end params: %+v", extra, end)
		}
	}
}

func TestN9MAlarmParamsACCdirection(t *testing.T) {
	d := newDecoder()
	for direction, name := range map[int]string{
		3:  "crash.event",
		4:  "rollover.event",
		6:  "harsh.acceleration.event",
		7:  "harsh.braking.event",
		10: "harsh.turn.left.event",
		11: "harsh.turn.right.event",
	} {
		extra := `"ACC_DIRECTION":` + strconv.Itoa(direction)
		start := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(124, 1, extra)))
		if start["accelerometer.alarm.event"] != true || start[name] != true ||
			start["accelerometer.alarm.enum"] != direction {
			t.Errorf("ACC_DIRECTION %d: params: %+v", direction, start)
		}
		end := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(124, 0, extra)))
		if end["accelerometer.alarm.event"] != false || end[name] != false ||
			end["accelerometer.alarm.enum"] != direction {
			t.Errorf("ACC_DIRECTION %d end: params: %+v", direction, end)
		}
	}
	other := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(124, 1, `"ACC_DIRECTION":99`)))
	if other["accelerometer.alarm.enum"] != 99 {
		t.Errorf("unlisted ACC_DIRECTION number dropped: %+v", other)
	}
	for name, v := range other {
		if _, ok := v.(bool); ok && name != "accelerometer.alarm.event" {
			t.Errorf("unlisted ACC_DIRECTION 99 raised %s = %v", name, v)
		}
	}
	nonNumber := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(124, 1, `"ACC_DIRECTION":"3"`)))
	if _, ok := nonNumber["accelerometer.alarm.enum"]; ok {
		t.Errorf("a non-number ACC_DIRECTION was read: %+v", nonNumber)
	}
	if _, ok := nonNumber["crash.event"]; ok {
		t.Errorf("a non-number ACC_DIRECTION raised a boolean: %+v", nonNumber)
	}
	if nonNumber["accelerometer.alarm.event"] != true {
		t.Errorf("row boolean missing with a non-number ACC_DIRECTION: %+v", nonNumber)
	}
}

func TestN9MAlarmParamsAType(t *testing.T) {
	d := newDecoder()
	for _, code := range []int{8, 51} {
		for value, name := range map[int]string{
			1: "overspeeding.event",
			3: "overspeeding.event",
			4: "harsh.braking.event",
		} {
			extra := `"ATYPE":` + strconv.Itoa(value)
			start := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 1, extra)))
			if start["speed.alarm.status"] != true || start[name] != true {
				t.Errorf("code %d ATYPE %d: params: %+v", code, value, start)
			}
			end := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 0, extra)))
			if end["speed.alarm.status"] != false || end[name] != false {
				t.Errorf("code %d ATYPE %d end: params: %+v", code, value, end)
			}
		}
		for _, extra := range []string{`"ATYPE":0`, `"ATYPE":2`} {
			other := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 1, extra)))
			for name, v := range other {
				if _, ok := v.(bool); ok && name != "speed.alarm.status" {
					t.Errorf("code %d %s raised %s = %v", code, extra, name, v)
				}
			}
		}
	}
}

func TestN9MAlarmEndWithoutExtrasClearsWhatTheStartRaised(t *testing.T) {
	d := newDecoder()
	for code, e := range n9mAlarmExtraBooleans {
		end := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(code, 0, "")))
		for _, name := range e.names {
			if v, ok := end[name]; !ok || v != false {
				t.Errorf("code %d end without extras: %s = %v (present %v), want false", code, name, v, ok)
			}
		}
	}
}

func TestN9MAlarmParamsStorageErrorCode(t *testing.T) {
	d := newDecoder()
	a := n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(3, 1, `"ERRORCODE":7`))
	got := d.N9MAlarmParams(a)
	if got["storage.media.malfunction"] != true || got["storage.error.code"] != 7 {
		t.Fatalf("storage error params: %+v", got)
	}
	end := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(3, 0, `"ERRORCODE":7`)))
	if end["storage.media.malfunction"] != false || end["storage.error.code"] != 7 {
		t.Fatalf("storage error end params: %+v", end)
	}
	nonNumber := d.N9MAlarmParams(n9mAlarmFromJSON(t, d, n9mAlarmParamsJSON(3, 1, `"ERRORCODE":"7"`)))
	if _, ok := nonNumber["storage.error.code"]; ok {
		t.Fatalf("a non-number ERRORCODE was read: %+v", nonNumber)
	}
}

func TestN9MAlarmPositionWithFixUsesP(t *testing.T) {
	d := newDecoder()
	a := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Video Loss","SER":"VL","ALARMTYPE":0,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","P":{"C":9940,"H":1209,"J":"151.209290","S":5500,"T":"20250218091650","V":0,"W":"-33.868820"}},"SESSION":"s1"}`)
	lastFix := contract.Position{
		Ident: "00D2000001", OccurredAt: time.Date(2025, 2, 18, 9, 16, 45, 0, time.UTC),
		Lat: -33.9, Lon: 151.2, SpeedKmh: 7,
	}
	pos := d.N9MAlarmPosition("00D2000001", lastFix, a)
	want := time.Date(2025, 2, 18, 9, 16, 50, 101_000_000, time.UTC)
	if !pos.OccurredAt.Equal(want) {
		t.Fatalf("alarm time %s, want %s", pos.OccurredAt, want)
	}
	if pos.Lat != -33.868820 || pos.Lon != 151.209290 || pos.SpeedKmh != 55 ||
		pos.HeadingDeg != 99 || pos.AltitudeM != 1209 || pos.Params["position.valid"] != true {
		t.Fatalf("alarm with a fix: %+v", pos)
	}
}

func TestN9MAlarmPositionWithPWithoutFixCopiesLastFix(t *testing.T) {
	d := newDecoder()
	a := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Video Loss","SER":"VL","ALARMTYPE":0,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","P":{"C":5000,"H":700,"J":"151.300000","S":900,"T":"20250218091650","V":1,"W":"-33.900000"}},"SESSION":"s1"}`)
	lastFix := contract.Position{
		Ident: "00D2000001", OccurredAt: time.Date(2025, 2, 18, 9, 16, 45, 0, time.UTC),
		Lat: -33.9, Lon: 151.2, SpeedKmh: 7, HeadingDeg: 50, AltitudeM: 12,
		Params: map[string]any{"position.valid": true, "din.1": 1},
	}
	pos := d.N9MAlarmPosition("00D2000001", lastFix, a)
	want := time.Date(2025, 2, 18, 9, 16, 50, 101_000_000, time.UTC)
	if !pos.OccurredAt.Equal(want) {
		t.Fatalf("alarm time %s, want %s", pos.OccurredAt, want)
	}
	if pos.Lat != lastFix.Lat || pos.Lon != lastFix.Lon || pos.SpeedKmh != lastFix.SpeedKmh ||
		pos.HeadingDeg != lastFix.HeadingDeg || pos.AltitudeM != lastFix.AltitudeM ||
		pos.Params["position.valid"] != false {
		t.Fatalf("alarm without a fix did not take the last fix: %+v", pos)
	}
	pos.Params["marker"] = true
	if _, ok := lastFix.Params["marker"]; ok {
		t.Fatal("an alarm shares the last fix's Params map")
	}
}

func TestN9MAlarmPositionWithoutPReadsCurrentTimeAsUTC(t *testing.T) {
	d := &Decoder{Loc: time.FixedZone("GMT-5", -5*3600), Now: func() time.Time { return fixed }}
	a := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Motion","SER":"MD","ALARMTYPE":2,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b"},"SESSION":"s1"}`)
	lastFix := contract.Position{
		Ident: "00D2000001", OccurredAt: time.Date(2025, 2, 18, 9, 16, 40, 0, time.UTC),
		Lat: -33.9, Lon: 151.2, SpeedKmh: 7, HeadingDeg: 50, AltitudeM: 12,
	}
	pos := d.N9MAlarmPosition("00D2000001", lastFix, a)
	if want := time.Date(2025, 2, 18, 9, 16, 45, 101_000_000, time.UTC); !pos.OccurredAt.Equal(want) {
		t.Fatalf("alarm position time %s, want %s", pos.OccurredAt, want)
	}
	if pos.Lat != lastFix.Lat || pos.Lon != lastFix.Lon || pos.SpeedKmh != lastFix.SpeedKmh ||
		pos.HeadingDeg != lastFix.HeadingDeg || pos.AltitudeM != lastFix.AltitudeM ||
		pos.Params["position.valid"] != false {
		t.Fatalf("alarm position at last fix: %+v", pos)
	}
}

func TestN9MAlarmPositionWithoutLastFixOrOlderHasNoPlace(t *testing.T) {
	d := newDecoder()
	a := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Video Loss","SER":"VL","ALARMTYPE":0,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","P":{"C":5000,"H":700,"J":"151.300000","S":900,"T":"20250218091650","V":1,"W":"-33.900000"}},"SESSION":"s1"}`)
	at := time.Date(2025, 2, 18, 9, 16, 50, 0, time.UTC)
	for _, tc := range []struct {
		name    string
		lastFix contract.Position
		place   bool
	}{
		{"no last fix", contract.Position{}, false},
		{"alarm two minutes older", contract.Position{OccurredAt: at.Add(2 * time.Minute), Lat: -33.9, Lon: 151.2, SpeedKmh: 7, HeadingDeg: 50, AltitudeM: 12}, false},
		{"alarm one minute older", contract.Position{OccurredAt: at.Add(time.Minute), Lat: -33.9, Lon: 151.2, SpeedKmh: 7, HeadingDeg: 50, AltitudeM: 12}, true},
	} {
		pos := d.N9MAlarmPosition("00D2000001", tc.lastFix, a)
		if pos.Params["position.valid"] != false {
			t.Fatalf("%s: valid = %v", tc.name, pos.Params["position.valid"])
		}
		if tc.place {
			if pos.Lat != tc.lastFix.Lat || pos.Lon != tc.lastFix.Lon || pos.SpeedKmh != tc.lastFix.SpeedKmh ||
				pos.HeadingDeg != tc.lastFix.HeadingDeg || pos.AltitudeM != tc.lastFix.AltitudeM {
				t.Fatalf("%s: place not copied: %+v", tc.name, pos)
			}
		} else if pos.Lat != 0 || pos.Lon != 0 || pos.SpeedKmh != 0 || pos.HeadingDeg != 0 || pos.AltitudeM != 0 {
			t.Fatalf("%s: place was sent: %+v", tc.name, pos)
		}
	}
}

func TestN9MAlarmPositionStartsSortBeforeEnds(t *testing.T) {
	d := newDecoder()
	raw := func(cmdType, cmdNo int) string {
		return `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Video Loss","SER":"VL","ALARMTYPE":0,"CMDNO":` +
			strconv.Itoa(cmdNo) + `,"CMDTYPE":` + strconv.Itoa(cmdType) +
			`,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","P":{"C":0,"H":0,"J":"151.209290","S":0,"T":"20250218091650","V":0,"W":"-33.868820"}},"SESSION":"s1"}`
	}
	base := time.Date(2025, 2, 18, 9, 16, 50, 0, time.UTC)
	start := d.N9MAlarmPosition("00D2000001", contract.Position{}, n9mAlarmFromJSON(t, d, raw(1, 899)))
	end := d.N9MAlarmPosition("00D2000001", contract.Position{}, n9mAlarmFromJSON(t, d, raw(0, 900)))
	if !start.OccurredAt.Equal(base.Add(549*time.Millisecond)) ||
		!end.OccurredAt.Equal(base.Add(550*time.Millisecond)) {
		t.Fatalf("start %s, end %s", start.OccurredAt, end.OccurredAt)
	}
	if !start.OccurredAt.Before(end.OccurredAt) {
		t.Fatal("an alarm end sorted before its start")
	}
	pre := d.N9MAlarmPosition("00D2000001", contract.Position{}, n9mAlarmFromJSON(t, d, raw(2, 0)))
	if !pre.OccurredAt.Equal(base.Add(100 * time.Millisecond)) {
		t.Fatalf("other CMDTYPE time %s", pre.OccurredAt)
	}
}

func TestN9MPositionWithoutFixUsesTheDeclaredRecorderZone(t *testing.T) {
	want := time.Date(2026, 12, 23, 9, 9, 13, 0, time.UTC)
	for _, tc := range []struct {
		name    string
		minutes int
		local   string
	}{
		{"utc", 0, "20261223090913"},
		{"east", 180, "20261223120913"},
		{"half hour", 330, "20261223143913"},
		{"west", -300, "20261223040913"},
	} {
		books, err := clock.Open("")
		if err != nil {
			t.Fatal(err)
		}
		books.Declare("00D2000001", time.Duration(tc.minutes)*time.Minute)
		d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return fixed }}
		raw := `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUS","PARAMETER":{"ACC":{"A":1},"P":{"C":0,"H":0,"J":"151.209290","S":0,"T":"` + tc.local + `","V":1,"W":"-33.868820"}}}`
		m, err := n9m.Parse([]byte(raw))
		if err != nil {
			t.Fatal(err)
		}
		st, err := m.IOStatus(d.LocOf("00D2000001"))
		if err != nil {
			t.Fatal(err)
		}
		pos, _ := d.N9MPosition("00D2000001", st.Position, st.Ignition)
		if !pos.OccurredAt.Equal(want) {
			t.Errorf("%s: time %s, want %s", tc.name, pos.OccurredAt, want)
		}
	}
}

func TestN9MCurrentTimeIsUTCOrDefaultLocalWithinSlack(t *testing.T) {
	at := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name   string
		offset time.Duration
		local  bool
	}{
		{"utc+3 utc", 3 * time.Hour, false},
		{"utc+3 local", 3 * time.Hour, true},
		{"utc-5 utc", -5 * time.Hour, false},
		{"utc-5 local", -5 * time.Hour, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			books, err := clock.Open("")
			if err != nil {
				t.Fatal(err)
			}
			books.Declare("00D2000001", tc.offset)
			d := &Decoder{Loc: time.UTC, Clocks: books, Now: func() time.Time { return at }}
			current := at
			if tc.local {
				wall := at.Add(tc.offset)
				current = time.Date(wall.Year(), wall.Month(), wall.Day(), wall.Hour(), wall.Minute(), wall.Second(), 0, time.UTC)
			}
			raw := `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Truck GPS Alarm","ALARMTYPE":105,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":` + strconv.FormatInt(current.Unix(), 10) + `,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","SER":"GPS_ALARM"},"SESSION":"s1"}`
			m, err := n9m.Parse([]byte(raw))
			if err != nil {
				t.Fatal(err)
			}
			a, err := m.Alarm(d.LocOf("00D2000001"))
			if err != nil {
				t.Fatal(err)
			}
			e, ok := d.N9MAlarm(Frame{Ident: "00D2000001"}, a)
			if !ok {
				t.Fatal("alarm was not read")
			}
			if !e.OccurredAt.Equal(at) {
				t.Fatalf("CURRENTTIME came out %s, want %s", e.OccurredAt, at)
			}
		})
	}
}

func TestN9MRowsAreMarkedUTC(t *testing.T) {
	d := newDecoder()
	pos, _ := d.n9mPosition("00D2000001", fixed, 1, 2, 3, 4, 5, true, nil)
	if !pos.UTC {
		t.Fatal("an N9M position was not marked UTC")
	}
	a := n9mAlarmFromJSON(t, d, `{"MODULE":"EVEM","OPERATION":"SENDALARMINFO","PARAMETER":{"ALARMNAME":"Truck GPS Alarm","ALARMTYPE":105,"CMDNO":1,"CMDTYPE":1,"CURRENTTIME":1739870205,"EVTUUID":"3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b","SER":"GPS_ALARM"},"SESSION":"s1"}`)
	apos := d.N9MAlarmPosition("00D2000001", contract.Position{}, a)
	if !apos.UTC {
		t.Fatal("an N9M alarm position was not marked UTC")
	}
	e, ok := d.N9MAlarm(Frame{Ident: "00D2000001"}, a)
	if !ok || !e.UTC {
		t.Fatalf("an N9M alarm event was not marked UTC: %+v %v", e, ok)
	}
}
