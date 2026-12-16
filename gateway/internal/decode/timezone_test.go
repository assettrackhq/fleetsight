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
