package clock

import (
	"path/filepath"
	"testing"
	"time"
)

var shanghai = time.FixedZone("GMT+8", 8*3600)

// at is a report received at recv from a camera whose clock runs offset from UTC, delay late.
func observe(b *Book, ident string, offset, delay time.Duration, recv time.Time, n int) {
	for i := 0; i < n; i++ {
		r := recv.Add(time.Duration(i) * 10 * time.Second)
		b.Observe(ident, r.Add(offset).Add(-delay), r)
	}
}

func TestLearnsEachCameraOwnZone(t *testing.T) {
	b, _ := Open("")
	recv := time.Date(2026, 12, 16, 14, 24, 48, 0, time.UTC)
	observe(b, "stockholm", time.Hour, 800*time.Millisecond, recv, 3)
	observe(b, "beijing", 8*time.Hour, 300*time.Millisecond, recv, 3)
	observe(b, "kathmandu", 5*time.Hour+45*time.Minute, time.Second, recv, 3)

	for ident, want := range map[string]time.Duration{
		"stockholm": time.Hour, "beijing": 8 * time.Hour, "kathmandu": 5*time.Hour + 45*time.Minute,
	} {
		if got, ok := b.Offset(ident); !ok || got != want {
			t.Errorf("%s: offset %v %v, want %v", ident, got, ok, want)
		}
	}
	// A camera's reading of 15:24:48 in Stockholm is 14:24:48 UTC.
	wall := time.Date(2026, 12, 16, 15, 24, 48, 0, b.Loc("stockholm", shanghai))
	if !wall.UTC().Equal(recv) {
		t.Errorf("stockholm 15:24:48 = %v, want %v", wall.UTC(), recv)
	}
}

func TestDefaultUntilReadingsAgree(t *testing.T) {
	b, _ := Open("")
	recv := time.Date(2026, 12, 16, 14, 15, 4, 0, time.UTC)
	// The first report after a boot carried a clock two hours ahead; then the real one.
	b.Observe("opel", recv.Add(2*time.Hour), recv)
	if b.Loc("opel", shanghai) != shanghai {
		t.Fatal("one reading changed the zone")
	}
	observe(b, "opel", 8*time.Hour, 0, recv.Add(time.Minute), 2)
	if _, ok := b.Offset("opel"); ok {
		t.Fatal("learned before three readings agreed")
	}
	observe(b, "opel", 8*time.Hour, 0, recv.Add(2*time.Minute), 1)
	if got, _ := b.Offset("opel"); got != 8*time.Hour {
		t.Fatalf("offset %v, want 8h", got)
	}
}

func TestChangesOnlyWhenTheNewZoneHolds(t *testing.T) {
	b, _ := Open("")
	recv := time.Date(2026, 3, 29, 0, 0, 0, 0, time.UTC)
	observe(b, "cam", time.Hour, 0, recv, 3)
	// Summer time: the camera moves to UTC+2. One stray reading in between changes nothing.
	b.Observe("cam", recv.Add(time.Hour).Add(3*time.Hour), recv.Add(time.Hour))
	observe(b, "cam", time.Hour, 0, recv.Add(2*time.Hour), 1)
	observe(b, "cam", 2*time.Hour, 0, recv.Add(3*time.Hour), 2)
	if got, _ := b.Offset("cam"); got != time.Hour {
		t.Fatalf("changed after two readings: %v", got)
	}
	observe(b, "cam", 2*time.Hour, 0, recv.Add(4*time.Hour), 1)
	if got, _ := b.Offset("cam"); got != 2*time.Hour {
		t.Fatalf("offset %v, want 2h", got)
	}
}

func TestIgnoresReadingsOffTheQuarterHour(t *testing.T) {
	b, _ := Open("")
	recv := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	// A report that waited seven minutes, a clock that drifted, a clock past any zone.
	observe(b, "late", time.Hour, 7*time.Minute, recv, 5)
	observe(b, "far", 20*time.Hour, 0, recv, 5)
	b.Observe("zero", time.Time{}, recv)
	// A clock never set after a boot reads 2000-01-01.
	for i := 0; i < 5; i++ {
		b.Observe("unset", time.Date(2000, 1, 1, 0, 0, i, 0, time.UTC), recv)
	}
	for _, ident := range []string{"late", "far", "zero", "unset"} {
		if _, ok := b.Offset(ident); ok {
			t.Errorf("%s learned an offset", ident)
		}
	}
}

func TestKeepsOffsetsAcrossRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	recv := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	observe(b, "west", -5*time.Hour, 0, recv, 3)

	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if got, ok := again.Offset("west"); !ok || got != -5*time.Hour {
		t.Fatalf("after restart: %v %v", got, ok)
	}
	if name := again.Loc("west", nil).String(); name != "UTC-05:00" {
		t.Errorf("zone name %q", name)
	}
}

func TestNilBookIsTheDefault(t *testing.T) {
	var b *Book
	b.Observe("x", time.Now(), time.Now())
	if b.Loc("x", shanghai) != shanghai {
		t.Fatal("nil book did not answer the default")
	}
}
