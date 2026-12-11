// The decoder runs once per position from every camera; this is what that costs.
// A thousand cameras at one report every five seconds is 200 decodes a second.
package decode

import (
	"testing"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/jsatl"
)

func benchBody(b *testing.B, extra ...jt808.Addition) []byte {
	b.Helper()
	l := jt808.Location{
		Status: 0b11, Lat: 59329300, Lon: 18068600, Altitude: 120, Speed: 624, Heading: 90,
		Time: deviceClock,
		Additions: append([]jt808.Addition{
			{ID: jt808.AddMileage, Data: u32(1234567)},
			{ID: jt808.AddRSSI, Data: []byte{0x1f}},
			{ID: jt808.AddSatellites, Data: []byte{0x0b}},
		}, extra...),
	}
	return l.AppendBody(nil)
}

func fatigue() jt808.Addition {
	return alarmFor(jsatl.ExtDMS, jsatl.DMSFatigue)
}

func alarmFor(ext, kind uint8) jt808.Addition {
	a := jsatl.Alarm{
		Ext: ext, ID: 42, Flag: jsatl.FlagStart, Type: kind, Level: jsatl.LevelSevere, Fatigue: 7,
		Speed: 62, Altitude: 120, Lat: 59329300, Lon: 18068600, Time: deviceClock, Status: 0b11,
		Sign: jsatl.Sign{
			Terminal: [7]byte{'0', '0', '0', '0', '0', '0', '1'},
			Time:     deviceClock, Serial: 7, Count: 2,
		},
	}
	return jt808.Addition{ID: ext, Data: a.AppendData(nil)}
}

// BenchmarkDecodeOnly measures the mapping with the report already parsed.
func BenchmarkDecodeOnly(b *testing.B) {
	d := newDecoder()
	var m jt808.Location
	if err := m.Decode(benchBody(b)); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	for b.Loop() {
		_ = d.Location("869951030000001", &m, 0)
	}
}

func BenchmarkDecodeOnlyWithAlarm(b *testing.B) {
	d := newDecoder()
	var m jt808.Location
	if err := m.Decode(benchBody(b, fatigue())); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	for b.Loop() {
		_ = d.Location("869951030000001", &m, 0)
	}
}

// BenchmarkPlainPosition is the common case: parsing and mapping a report with no alarm.
func BenchmarkPlainPosition(b *testing.B) {
	d := newDecoder()
	raw := benchBody(b)
	var m jt808.Location

	b.ReportAllocs()
	for b.Loop() {
		if err := m.Decode(raw); err != nil {
			b.Fatal(err)
		}
		_ = d.Location("869951030000001", &m, 0)
	}
}

// BenchmarkAlarmingPosition is a report that carries a fatigue alarm with attachments.
func BenchmarkAlarmingPosition(b *testing.B) {
	d := newDecoder()
	raw := benchBody(b, fatigue())
	var m jt808.Location

	b.ReportAllocs()
	for b.Loop() {
		if err := m.Decode(raw); err != nil {
			b.Fatal(err)
		}
		_ = d.Location("869951030000001", &m, 0)
	}
}

// BenchmarkAlarmWord is a report where every standard alarm bit is set: the worst case
// for turning the alarm word into names.
func BenchmarkAlarmWord(b *testing.B) {
	d := newDecoder()
	l := jt808.Location{
		Alarm: 0xFFFFFFFF, Status: 0b11, Lat: 59329300, Lon: 18068600,
		Altitude: 120, Speed: 624, Heading: 90, Time: deviceClock,
	}
	raw := l.AppendBody(nil)
	var m jt808.Location

	b.ReportAllocs()
	for b.Loop() {
		if err := m.Decode(raw); err != nil {
			b.Fatal(err)
		}
		_ = d.Location("869951030000001", &m, 0xFFFFFFFF)
	}
}
