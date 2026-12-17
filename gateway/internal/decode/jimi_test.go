// The Jimi profile over the wire: telemetry onto the position, a known code as an event, an unknown one to the journal.
// No capture of a JC camera exists, so the bodies are built from the dialect's documented layout.
package decode

import (
	"encoding/binary"
	"testing"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/jimi"
)

// extended builds the one addition the dialect defines: a sub-type, a length and a payload.
func extended(sub uint16, payload ...byte) jt808.Addition {
	data := binary.BigEndian.AppendUint16(nil, sub)
	data = append(data, byte(len(payload)))
	return jt808.Addition{ID: jimi.AddExtended, Data: append(data, payload...)}
}

// alarmCode builds the other shape: the two bytes are the code itself, with nothing after.
func alarmCode(code uint16) jt808.Addition {
	return jt808.Addition{ID: jimi.AddExtended, Data: binary.BigEndian.AppendUint16(nil, code)}
}

func jimiDecoder() *Decoder {
	d := newDecoder()
	d.Profile = func(string) Profile { return jimiProfile{} }
	return d
}

func TestJimiPowerLandsOnThePosition(t *testing.T) {
	d := jimiDecoder()
	// Charging, four bars, 4.12 V in the cell, signal 23, 24.00 V from the vehicle.
	res := d.Location("358001", report(t, 0, 0, 40, extended(jimi.SubPower,
		0x01, 0x04, 0x01, 0x9c, 23, 0x09, 0x60)), 0)

	p := res.Position.Params
	want := map[string]any{
		"jt808.0xe8": "2003070104019c170960", "jt808.0xe8_0x2003_1": uint64(1),
		"jt808.0xe8_0x2003_2": uint64(4), "jt808.0xe8_0x2003_3": uint64(412),
		"jt808.0xe8_0x2003_4": uint64(23), "jt808.0xe8_0x2003_5": uint64(2400),
	}
	for k, v := range want {
		if p[k] != v {
			t.Fatalf("%s: %v, params %v", k, p[k], p)
		}
	}
	if len(res.Events) != 0 {
		t.Fatalf("telemetry is not an event: %+v", res.Events)
	}
}

func TestJimiStatusSetsOnlyWhatTheReportCarried(t *testing.T) {
	d := jimiDecoder()
	// One item: the cell at 3.90 V. The supply is absent, and absent is not zero.
	payload := binary.BigEndian.AppendUint16(nil, jimi.ItemBattery)
	payload = append(payload, 2, 0x01, 0x86)
	// And the SIM's identifier, ten bytes, which stays hex.
	payload = append(binary.BigEndian.AppendUint16(payload, jimi.ItemICCID), 10)
	payload = append(payload, 0x89, 0x01, 0x41, 0x03, 0x21, 0x11, 0x18, 0x51, 0x07, 0x20)
	res := d.Location("358001", report(t, 0, 0, 0, extended(jimi.SubStatus, payload...)), 0)

	p := res.Position.Params
	if p["jt808.0xe8_0x2005_0x0001"] != uint64(390) || p["jt808.0xe8_0x2005_0x0005"] != "89014103211118510720" {
		t.Fatalf("params: %v", p)
	}
	if v, sent := p["jt808.0xe8_0x2005_0x2001"]; sent {
		t.Fatalf("a supply nobody reported: %v", v)
	}
}

func TestJimiAlarmCodeBecomesTheProductsEvent(t *testing.T) {
	d := jimiDecoder()
	var journal int
	d.Unknown = func(uint8, []byte, Frame) { journal++ }

	res := d.Location("358001", report(t, 0, 0, 60, alarmCode(jimi.AlarmBrakingAlt)), 0)
	if len(res.Events) != 1 || res.Events[0].Type != "harsh_brake" {
		t.Fatalf("want one harsh_brake, got %+v", res.Events)
	}
	if res.Events[0].Source != sourceJimi {
		t.Fatalf("source: %s", res.Events[0].Source)
	}
	if journal != 0 {
		t.Fatalf("a code the build knows went to the journal as well")
	}
}

// The two codes a behaviour carries are read as the same behaviour on purpose: what
// separates them is unconfirmed, and one event with the right word beats two with a
// made-up distinction.
func TestJimiBothBrakingCodesAreTheSameBehaviour(t *testing.T) {
	d := jimiDecoder()
	a := d.Location("358001", report(t, 0, 0, 60, alarmCode(jimi.AlarmBraking)), 0)
	b := d.Location("358001", report(t, 0, 0, 60, alarmCode(jimi.AlarmBrakingAlt)), 0)
	if len(a.Events) != 1 || len(b.Events) != 1 || a.Events[0].Type != b.Events[0].Type {
		t.Fatalf("%+v vs %+v", a.Events, b.Events)
	}
}

func TestJimiUnknownCodeWaitsInTheJournal(t *testing.T) {
	d := jimiDecoder()
	var got []byte
	var id uint8
	d.Unknown = func(add uint8, data []byte, _ Frame) { id, got = add, data }

	// 0x0C05 is the dialect's own general alarm: a code with no product meaning, which
	// is the case this profile must not invent a word for.
	res := d.Location("358001", report(t, 0, 0, 0, alarmCode(jimi.AlarmGeneral)), 0)
	if len(res.Events) != 0 {
		t.Fatalf("a guess reached the product: %+v", res.Events)
	}
	if id != jimi.AddExtended || len(got) != 2 {
		t.Fatalf("the bytes did not reach the journal: %#x %#x", id, got)
	}
}

func TestJimiUploadModeRaisesNothing(t *testing.T) {
	d := jimiDecoder()
	var journal int
	d.Unknown = func(uint8, []byte, Frame) { journal++ }

	res := d.Location("358001", report(t, 0, 0, 0, extended(jimi.SubUpload, 0x01, 0x01)), 0)
	// Neither field is in the contract, and read bytes are not unknown bytes.
	if len(res.Events) != 0 || journal != 0 {
		t.Fatalf("events %+v, journal %d", res.Events, journal)
	}
}

// A camera nobody profiled must not have 0xE8 read as the dialect's: it is a vendor's own
// id, and the default reading of an id this build does not assign is the journal.
func TestWithoutTheProfileTheAdditionIsJustUnknownBytes(t *testing.T) {
	d := newDecoder()
	var journal int
	d.Unknown = func(uint8, []byte, Frame) { journal++ }

	res := d.Location("358001", report(t, 0, 0, 60, alarmCode(jimi.AlarmBrakingAlt)), 0)
	if len(res.Events) != 0 {
		t.Fatalf("an unprofiled camera raised the dialect's event: %+v", res.Events)
	}
	if journal != 1 {
		t.Fatalf("the bytes should have been journalled once, were %d times", journal)
	}
}

// A truncated addition is a camera or a reading this build has wrong, and either way the
// bytes go to the journal instead of becoming a confident nil.
func TestJimiATruncatedSubTypeJournalsInsteadOfGuessing(t *testing.T) {
	d := jimiDecoder()
	var journal int
	d.Unknown = func(uint8, []byte, Frame) { journal++ }

	res := d.Location("358001", report(t, 0, 0, 0, extended(jimi.SubPower, 0x01, 0x04)), 0)
	if _, sent := res.Position.Params["jt808.0xe8_0x2003_3"]; sent || len(res.Events) != 0 || journal != 1 {
		t.Fatalf("params %v, events %+v, journal %d", res.Position.Params, res.Events, journal)
	}
}
