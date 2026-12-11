// The bus dialect is checked on the one genuine report that carries both readings of the same ids.
// The same frame is decoded for a named terminal and for an ordinary camera, which is the whole point of the opt-in.
package decode

import (
	"encoding/hex"
	"testing"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/streamax"
)

// busCapture is a 0x0200 body from a bus-dispatch terminal, the fixture the dialect itself
// is verified against: route 300 on addition 0x16, service 0x01 on 0x17, a 44.0 km/h limit
// on 0xE4, and a T/JSATL12 lane-departure alarm on 0x64, all in one report.
const busCapture = "000000020004000301661F1306A1424E002E01C2008A2205260822290104000AB72103020000" +
	"E40201B8110600000000002C2504000000002B040000000030010431010D16040000012C1701011804010C" +
	"0000642F0A36C44501020100000000002D002E01661F1306A1424E220526082228000138313500494F4E22" +
	"0526082228000200"

func busReport(t *testing.T) *jt808.Location {
	t.Helper()
	raw, err := hex.DecodeString(busCapture)
	if err != nil {
		t.Fatalf("fixture: %v", err)
	}
	var l jt808.Location
	if err := l.Decode(raw); err != nil {
		t.Fatalf("a captured report should decode: %v", err)
	}
	return &l
}

func TestBusTerminalPutsItsRouteOnTheReportsEvents(t *testing.T) {
	d := newDecoder()
	d.Profile = func(string) Profile { return busProfile{} }

	res := d.Location("2080229926", busReport(t), 0)
	if len(res.Events) != 1 {
		t.Fatalf("want the one T/JSATL12 alarm, got %d events: %+v", len(res.Events), res.Events)
	}
	e := res.Events[0]
	if e.Type != "lane_departure" {
		t.Fatalf("type: %s", e.Type)
	}
	// The dialect's items ride on the event the same report raised, because the contract
	// has no field of its own for a route or for what the bus is doing on it.
	if e.Detail["route"] != uint32(300) {
		t.Fatalf("route: %+v", e.Detail)
	}
	if e.Detail["service"] != "outbound" {
		t.Fatalf("service: %+v", e.Detail)
	}
	if e.Detail["speedLimitKmh"] != 44.0 {
		t.Fatalf("speed limit: %+v", e.Detail)
	}
	// The event is still the standard's, with its own detail and its attachment request.
	if e.Source != "jsatl12/0x64" || len(res.Attach) != 1 {
		t.Fatalf("the standard alarm was read as something else: %+v %+v", e, res.Attach)
	}
	if res.Health != nil {
		t.Fatalf("a bus terminal says nothing about its lenses on these ids: %+v", res.Health)
	}
}

func TestOnlyTheNamedTerminalsSpeakTheDialect(t *testing.T) {
	d := newDecoder()
	d.Profile = func(ident string) Profile {
		if ident == "2080229926" {
			return busProfile{}
		}
		return nil
	}

	// The same frame from a camera nobody named is read as JT/T 1078 means it, which is
	// why the dialect is per device: route 300 is 0x0000012C, and that word of covered
	// channels is four lenses this gateway would otherwise raise for every report.
	plain := d.Location("869951030000001", busReport(t), 0)
	var covered int
	for _, e := range plain.Events {
		if e.Type == "camera_obstructed" {
			covered++
		}
	}
	if covered != 4 {
		t.Fatalf("want the four lenses the route code looks like, got %d: %+v", covered, plain.Events)
	}
	if plain.Health == nil || plain.Health.Obstructed == nil || !*plain.Health.Obstructed {
		t.Fatalf("health: %+v", plain.Health)
	}
	for _, e := range plain.Events {
		if e.Detail["route"] != nil {
			t.Fatalf("a camera nobody named has no route: %+v", e.Detail)
		}
	}

	bus := d.Location("2080229926", busReport(t), 0)
	for _, e := range bus.Events {
		if e.Type == "camera_obstructed" {
			t.Fatalf("the named terminal reported a route, not a covered lens: %+v", e)
		}
	}
}

func TestDrivingExceptionWithFatigueBehindItIsAnEvent(t *testing.T) {
	d := newDecoder()
	d.Profile = func(string) Profile { return busProfile{} }
	m := report(t, 0, 0b11, 624,
		jt808.Addition{ID: streamax.AddException, Data: []byte{0x09, 0x02}})

	res := d.Location("2080229926", m, 0)
	if len(res.Events) != 1 {
		t.Fatalf("want one event, got %d: %+v", len(res.Events), res.Events)
	}
	e := res.Events[0]
	if e.Type != "fatigue" || e.Severity != 4 {
		t.Fatalf("type and severity: %s %d", e.Type, e.Severity)
	}
	if e.Source != sourceException {
		t.Fatalf("source: %s", e.Source)
	}
	if e.Detail["behaviour"] != uint8(0x09) || e.Detail["fatigueLevel"] != uint8(0x02) {
		t.Fatalf("detail: %+v", e.Detail)
	}
	if res.Health != nil {
		t.Fatalf("0x15 is not a count of dead channels here: %+v", res.Health)
	}
}

func TestWhatTheDialectCannotNameGoesToTheJournal(t *testing.T) {
	d := newDecoder()
	d.Profile = func(string) Profile { return busProfile{} }
	var noted []uint8
	d.Unknown = func(id uint8, data []byte, f Frame) { noted = append(noted, id) }
	m := report(t, 0, 0b11, 624,
		// A word of video alarm flags with no published table, and a driving exception
		// with no fatigue behind it: numbers this build has no words for.
		jt808.Addition{ID: streamax.AddVideoAlarm, Data: u32(0b101)},
		jt808.Addition{ID: streamax.AddException, Data: []byte{0x04, 0x00}})

	res := d.Location("2080229926", m, 0)
	if len(res.Events) != 0 {
		t.Fatalf("a guess was made: %+v", res.Events)
	}
	if len(noted) != 2 || noted[0] != streamax.AddException || noted[1] != streamax.AddVideoAlarm {
		t.Fatalf("both belong in the raw journal, got %#v", noted)
	}
}
