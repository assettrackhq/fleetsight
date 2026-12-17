package mapping

import (
	"encoding/hex"
	"encoding/json"
	"math"
	"os"
	"reflect"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/assettrackhq/teltonika"

	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
)

const l0209 = "00000000000000678e01000001a2369cb79001174fd9450ce910170000000003000000f00010000600ef0100f00000150300450200010100715f0008004232280018000000430fe400440000000900570011000d0012fff40013ffd70002001019b7346301c100000000000000000100001a4b"

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func eq(t *testing.T, name string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s = %#v, want %#v", name, got, want)
	}
}

func TestTraccarL0209(t *testing.T) {
	raw, err := hex.DecodeString(l0209)
	must(t, err)
	_, pkt, _, err := teltonika.Split(raw, 1<<16)
	must(t, err)
	data, err := teltonika.Data(pkt)
	must(t, err)
	var avl teltonika.AVL
	must(t, (teltonika.Decoder{}).Decode(&avl, data))
	if len(avl.Records) != 1 {
		t.Fatalf("records = %d", len(avl.Records))
	}
	received := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	pos, evs := Default().Map("863165000000001", &avl.Records[0], "live", received)
	if pos.OccurredAt.UnixMilli() != 1796212570000 || pos.ReceivedAt != received || pos.Kind != "live" {
		t.Errorf("position header = %+v", pos)
	}
	eq(t, "Satellites", pos.Satellites != nil && *pos.Satellites == 3, true)
	for k, want := range map[string]any{
		"position.valid": false, "engine.ignition.status": true, "movement.status": false,
		"gsm.signal.level": 3.0, "battery.level": 95.0,
	} {
		eq(t, k, pos.Params[k], want)
	}
	v, ok := pos.Params["external.powersource.voltage"].(float64)
	eq(t, "voltage", ok && math.Abs(v-12.84) < 1e-9, true)
	eq(t, "events", len(evs), 0)
}

var fixGPS = teltonika.GPS{Latitude: 557500000, Longitude: 376166667, Altitude: 150, Angle: 180, Satellites: 5, Speed: 42}

type eventCase struct {
	name, typ, source string
	priority          uint8
	eventID           uint16
	ios               []teltonika.IO
	detail            map[string]any
}

func TestEventRules(t *testing.T) {
	const ts = uint64(1796212570000)
	received := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	io := func(id uint16, v uint64) teltonika.IO { return teltonika.IO{ID: id, Width: 1, Value: v} }
	cases := []eventCase{
		{"sos", "sos", "teltonika/priority", 2, 0, nil, nil},
		{"collision", "collision", "teltonika/io247", 0, 247, []teltonika.IO{io(247, 7)}, map[string]any{"value": float64(7)}},
		{"overspeed", "overspeed", "teltonika/io255", 0, 255, []teltonika.IO{io(255, 88)}, map[string]any{"speed": float64(88)}},
		{"power_cut", "power_cut", "teltonika/io252", 0, 252, []teltonika.IO{io(252, 1)}, nil},
		{"tow", "tow", "teltonika/io246", 0, 246, []teltonika.IO{io(246, 1)}, nil},
		{"ignition_on", "ignition_on", "teltonika/io239", 0, 239, []teltonika.IO{io(239, 1)}, nil},
		{"ignition_off", "ignition_off", "teltonika/io239", 0, 239, []teltonika.IO{io(239, 0)}, nil},
		{"harsh_accel", "harsh_accel", "teltonika/io253", 0, 253, []teltonika.IO{io(253, 1), io(254, 12)}, map[string]any{"value": float64(12)}},
		{"harsh_brake", "harsh_brake", "teltonika/io253", 0, 253, []teltonika.IO{io(253, 2), io(254, 12)}, map[string]any{"value": float64(12)}},
		{"harsh_corner", "harsh_corner", "teltonika/io253", 0, 253, []teltonika.IO{io(253, 3), io(254, 12)}, map[string]any{"value": float64(12)}},
		{"device_fault", "device_fault", "teltonika/io249", 0, 249, []teltonika.IO{io(249, 1)}, map[string]any{"reason": "jamming"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := &teltonika.Record{Timestamp: ts, Priority: c.priority, GPS: fixGPS, EventID: c.eventID, IOs: c.ios}
			pos, evs := Default().Map("id", r, "batch", received)
			if len(evs) != 1 {
				t.Fatalf("events = %d", len(evs))
			}
			e := evs[0]
			eq(t, "type/source", [2]string{e.Type, e.Source}, [2]string{c.typ, c.source})
			eq(t, "detail", e.Detail, c.detail)
			eq(t, "key", e.Key, "id:"+c.typ+":"+strconv.FormatUint(ts, 10))
			eq(t, "ident/severity", [2]any{e.Ident, e.Severity}, [2]any{"id", decode.Severity(c.typ)})
			eq(t, "times", [2]time.Time{e.OccurredAt, e.ReceivedAt}, [2]time.Time{pos.OccurredAt, received})
			eq(t, "speed", e.SpeedKmh != nil && *e.SpeedKmh == float64(fixGPS.Speed), true)
			eq(t, "lat/lon", e.Lat != nil && e.Lon != nil && *e.Lat == pos.Lat && *e.Lon == pos.Lon, true)
		})
	}
	r := &teltonika.Record{Timestamp: ts, EventID: 247, GPS: teltonika.GPS{Satellites: 0}, IOs: []teltonika.IO{io(247, 1)}}
	_, evs := Default().Map("id", r, "batch", received)
	eq(t, "no-fix event", len(evs) == 1 && evs[0].Lat == nil && evs[0].Lon == nil, true)
	r = &teltonika.Record{Timestamp: ts, EventID: 253, GPS: fixGPS, IOs: []teltonika.IO{io(253, 1)}}
	_, evs = Default().Map("id", r, "batch", received)
	eq(t, "harsh event without 254", len(evs) == 1 && evs[0].Detail == nil, true)
}

func TestParams(t *testing.T) {
	received := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	r := &teltonika.Record{
		Timestamp: 1000, GPS: fixGPS,
		IOs: []teltonika.IO{
			{ID: 72, Width: 2, Value: 0xFF9C}, {ID: 78, Width: 8, Value: 0},
			{ID: 253, Width: 1, Value: 3}, {ID: 254, Width: 1, Value: 5}, {ID: 9999, Width: 1, Value: 123},
		},
		NXs: []teltonika.NX{{ID: 385, Value: []byte{0xAB, 0x01}}, {ID: 999, Value: []byte{0x0A, 0xFF}}},
	}
	pos, _ := Default().Map("id", r, "batch", received)
	for k, want := range map[string]any{
		"position.valid": true, "sensor.temperature.1": -10.0, "harsh.cornering.angle": 5.0,
		"teltonika.9999": 123.0, "ble.beacons": "ab01", "teltonika.999": "0aff",
	} {
		eq(t, k, pos.Params[k], want)
	}
	eq(t, "zero iButton omitted", pos.Params["ibutton.code"], nil)
	eq(t, "cornering kept acceleration name", pos.Params["absolute.acceleration"], nil)
	r = &teltonika.Record{
		Timestamp: 1000, GPS: fixGPS,
		IOs: []teltonika.IO{{ID: 78, Width: 8, Value: 0x0102030405060708}, {ID: 254, Width: 1, Value: 7}},
	}
	pos, _ = Default().Map("id", r, "batch", received)
	eq(t, "ibutton.code", pos.Params["ibutton.code"], "0807060504030201")
	eq(t, "absolute.acceleration", pos.Params["absolute.acceleration"], 7.0)
}

func TestEventTypesListedInContract(t *testing.T) {
	b, err := os.ReadFile("../../../../packages/contract/fixtures/event-types.json")
	must(t, err)
	var listed []string
	must(t, json.Unmarshal(b, &listed))
	for _, typ := range []string{
		"sos", "collision", "overspeed", "power_cut", "tow", "ignition_on", "ignition_off",
		"harsh_accel", "harsh_brake", "harsh_corner", "device_fault",
	} {
		eq(t, typ+" listed", slices.Contains(listed, typ), true)
	}
}

func TestAnOutOfRangeTimestampFallsBackToReceived(t *testing.T) {
	received := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	for _, ts := range []uint64{253402300800000, ^uint64(0)} {
		r := &teltonika.Record{Timestamp: ts, Priority: 2, GPS: fixGPS}
		pos, evs := Default().Map("id", r, "live", received)
		if !pos.OccurredAt.Equal(received) {
			t.Errorf("timestamp %d: occurred %v, want %v", ts, pos.OccurredAt, received)
		}
		if _, err := json.Marshal(pos); err != nil {
			t.Errorf("timestamp %d: position does not encode: %v", ts, err)
		}
		if len(evs) != 1 || !evs[0].OccurredAt.Equal(received) {
			t.Fatalf("timestamp %d: events = %+v", ts, evs)
		}
		if _, err := json.Marshal(evs[0]); err != nil {
			t.Errorf("timestamp %d: event does not encode: %v", ts, err)
		}
	}
}
