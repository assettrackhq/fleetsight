// The N9M readers on the AD Plus 2.0 samples: the JSON and binary positions, the partial
// telemetry fields carried under standard parameter names, and the alarm event.
package decode

import (
	"bytes"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"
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
	if want := time.Date(2025, 2, 18, 1, 16, 50, 0, time.UTC); !e.OccurredAt.Equal(want) {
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

func TestN9MAlarmWithoutPositionReadsCurrentTimeAsDeviceClock(t *testing.T) {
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
	if want := time.Date(2025, 2, 18, 14, 16, 45, 0, time.UTC); !e.OccurredAt.Equal(want) {
		t.Fatalf("alarm time %s, want %s", e.OccurredAt, want)
	}
}
