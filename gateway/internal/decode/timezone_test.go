package decode

import (
	"testing"
	"time"

	"github.com/assettrackhq/jt808"

	"github.com/assettrackhq/fleetsight/gateway/internal/clock"
)

func eb(items ...[]byte) jt808.Addition {
	var data []byte
	for _, it := range items {
		data = append(data, it...)
	}
	return jt808.Addition{ID: 0xEB, Data: data}
}

func TestTheZoneACameraStatesIsRead(t *testing.T) {
	alarmBits := []byte{0x00, 0x06, 0x00, 0x89, 0xff, 0xff, 0xff, 0xff} // what an EH26 sends
	for _, c := range []struct {
		name  string
		value []byte
		want  time.Duration
		ok    bool
	}{
		{"warsaw", []byte{1, 0, 0, 0, 0, 0, 0, 0}, time.Hour, true},
		{"kathmandu", []byte{5, 45, 0, 0, 0, 0, 0, 0}, 5*time.Hour + 45*time.Minute, true},
		{"newfoundland", []byte{0xfd, 30, 0}, -3*time.Hour - 30*time.Minute, true},
		{"watermark only", []byte{2, 0, 1}, 0, true},
		{"no flag", []byte{8, 0}, 8 * time.Hour, true},
		{"out of range", []byte{13, 0, 0}, 0, false},
		{"odd minutes", []byte{1, 20, 0}, 0, false},
	} {
		item := append([]byte{0, byte(2 + len(c.value)), 0x01, 0x31}, c.value...)
		l := &jt808.Location{Additions: []jt808.Addition{eb(alarmBits, item)}}
		got, ok := declaredZone(l)
		if got != c.want || ok != c.ok {
			t.Errorf("%s: %v %v, want %v %v", c.name, got, ok, c.want, c.ok)
		}
	}
	if _, ok := declaredZone(&jt808.Location{Additions: []jt808.Addition{eb(alarmBits)}}); ok {
		t.Error("a block without the item stated a zone")
	}
}

// The first report that states UTC+1 is already read in it: 15:24:48 on the camera is 14:24:48Z.
func TestAStatedZoneTimesTheReportThatCarriesIt(t *testing.T) {
	clocks, _ := clock.Open("")
	d := &Decoder{Loc: time.FixedZone("GMT+8", 8*3600), Clocks: clocks, Now: time.Now}
	l := &jt808.Location{
		Time:      jt808.Time{Year: 26, Month: 12, Day: 16, Hour: 15, Minute: 24, Second: 48},
		Additions: []jt808.Addition{eb([]byte{0, 10, 0x01, 0x31, 1, 0, 0, 0, 0, 0, 0, 0})},
	}
	got := d.Location("eh26", l, 0).Position.OccurredAt
	if want := time.Date(2026, 12, 16, 14, 24, 48, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("at %v, want %v", got, want)
	}
	if off, ok := clocks.Offset("eh26"); !ok || off != time.Hour {
		t.Fatalf("declared %v %v, want UTC+1", off, ok)
	}
}

// A zone stated later, after the connection declared one, moves the camera and dates the report.
func TestALaterZoneStatementWins(t *testing.T) {
	clocks, _ := clock.Open("")
	d := &Decoder{Loc: time.UTC, Clocks: clocks, Now: time.Now}
	clocks.Declare("eh26", time.Hour)
	l := &jt808.Location{
		Time:      jt808.Time{Year: 26, Month: 12, Day: 16, Hour: 15, Minute: 24, Second: 48},
		Additions: []jt808.Addition{eb([]byte{0, 10, 0x01, 0x31, 2, 0, 0, 0, 0, 0, 0, 0})},
	}
	got := d.Location("eh26", l, 0).Position.OccurredAt
	if want := time.Date(2026, 12, 16, 13, 24, 48, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("at %v, want %v", got, want)
	}
	if off, ok := clocks.Offset("eh26"); !ok || off != 2*time.Hour {
		t.Fatalf("declared %v %v, want UTC+2", off, ok)
	}
}

func TestTheZoneInSystemInfoIsRead(t *testing.T) {
	sample1 := "\x00*getinfo:system#MChip:BC78#...#SWVer:EH26EZ001JTS210V001_260819_140728#...#RTC:2026-12-20 18:26:00#gsenS:OK#DEVID:02081107352#power:13.1#GMT:+1:0#devType:EH26#ecFences:*"
	sample2 := "\x00*getinfo:system#...#RTC:2026-12-17 10:24:17#gsenS:OK#DEVID:13342746312#power:12.34#GMT:+8:0*"
	for _, c := range []struct {
		name string
		body string
		want time.Duration
		ok   bool
	}{
		{"live EH26", sample1, time.Hour, true},
		{"live EH80", sample2, 8 * time.Hour, true},
		{"utc", "\x00*getinfo:system#GMT:+0:0*", 0, true},
		{"newfoundland", "\x00*getinfo:system#GMT:-3:30*", -3*time.Hour - 30*time.Minute, true},
		{"half hour west", "\x00*getinfo:system#GMT:-0:30*", -30 * time.Minute, true},
		{"kathmandu", "\x00*getinfo:system#GMT:+5:45*", 5*time.Hour + 45*time.Minute, true},
		{"padded", "\x00*getinfo:system#GMT:+08:00*", 8 * time.Hour, true},
		{"after star", "\x00*GMT:+1:0*", time.Hour, true},
		{"missing", "\x00*getinfo:system#RTC:2026-12-20 18:26:00*", 0, false},
		{"no sign", "\x00*getinfo:system#GMT:8:0*", 0, false},
		{"no minutes", "\x00*getinfo:system#GMT:+8*", 0, false},
		{"sixty minutes", "\x00*getinfo:system#GMT:+8:60*", 0, false},
		{"junk", "\x00\xff\xfe#GMT:+1:x*", 0, false},
		{"key not at boundary", "\x00*getinfo:system#XGMT:+2:0*", 0, false},
	} {
		got, ok := SystemInfoZone([]byte(c.body))
		if got != c.want || ok != c.ok {
			t.Errorf("%s: %v %v, want %v %v", c.name, got, ok, c.want, c.ok)
		}
	}
}

func TestTheClockInSystemInfoIsRead(t *testing.T) {
	for _, c := range []struct {
		name string
		body string
		want time.Time
		ok   bool
	}{
		{"live EH26", "\x00*getinfo:system#RTC:2026-12-20 18:26:00#GMT:+1:0*",
			time.Date(2026, 12, 20, 18, 26, 0, 0, time.UTC), true},
		{"live EH80", "\x00*getinfo:system#RTC:2026-12-17 10:24:17#GMT:+8:0*",
			time.Date(2026, 12, 17, 10, 24, 17, 0, time.UTC), true},
		{"missing", "\x00*getinfo:system#GMT:+1:0*", time.Time{}, false},
		{"empty", "\x00*getinfo:system#RTC:#GMT:+1:0*", time.Time{}, false},
		{"bad month", "\x00*getinfo:system#RTC:2026-13-20 18:26:00#GMT:+1:0*", time.Time{}, false},
		{"no seconds", "\x00*getinfo:system#RTC:2026-12-20 18:26#GMT:+1:0*", time.Time{}, false},
		{"junk", "\x00*getinfo:system#RTC:yesterday#GMT:+1:0*", time.Time{}, false},
		{"key not at boundary", "\x00*getinfo:system#XRTC:2026-12-20 18:26:00#GMT:+1:0*", time.Time{}, false},
	} {
		got, ok := SystemInfoClock([]byte(c.body))
		if !got.Equal(c.want) || ok != c.ok {
			t.Errorf("%s: %v %v, want %v %v", c.name, got, ok, c.want, c.ok)
		}
	}
}
