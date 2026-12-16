package clock

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

var shanghai = time.FixedZone("GMT+8", 8*3600)

func TestADeclaredZoneIsKeptAcrossARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	b, _ := Open(path)
	b.Declare("cam", 2*time.Hour)
	b.Declare("cam", time.Hour)
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if off, ok := again.Offset("cam"); !ok || off != time.Hour {
		t.Fatalf("after a restart: %v %v, want the last declaration", off, ok)
	}
	if name := again.Loc("cam", shanghai).String(); name != "UTC+01:00" {
		t.Fatalf("zone %q", name)
	}
}

func TestOnlyWholeQuarterHoursInsideTheZonesAreTaken(t *testing.T) {
	b, _ := Open("")
	for _, bad := range []time.Duration{7 * time.Minute, 15 * time.Hour, -13 * time.Hour} {
		b.Declare("cam", bad)
	}
	if _, ok := b.Offset("cam"); ok {
		t.Fatal("an impossible zone was kept")
	}
	b.Declare("cam", 5*time.Hour+45*time.Minute)
	if name := b.Loc("cam", shanghai).String(); name != "UTC+05:45" {
		t.Fatalf("zone %q", name)
	}
}

func TestACameraThatStatesNothingIsReadInTheDefault(t *testing.T) {
	b, _ := Open("")
	if b.Loc("unknown", shanghai) != shanghai {
		t.Fatal("an unknown camera was not read in the default")
	}
	var nilBook *Book
	nilBook.Declare("x", time.Hour)
	if nilBook.Loc("x", shanghai) != shanghai {
		t.Fatal("nil book did not answer the default")
	}
}

// The build before this one guessed zones from traffic and wrote them as a bare number, a
// "learned" or a "pinned" key. None is kept: only what a camera declares is.
func TestGuessesFromAnOlderFileAreDropped(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	old := `{"a":3600,"b":{"learned":28800},"c":{"pinned":7200},"d":{"declared":3600}}`
	if err := os.WriteFile(path, []byte(old), 0o644); err != nil {
		t.Fatal(err)
	}
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, ident := range []string{"a", "b", "c"} {
		if _, ok := b.Offset(ident); ok {
			t.Errorf("%s kept a zone it never declared", ident)
		}
	}
	if off, ok := b.Offset("d"); !ok || off != time.Hour {
		t.Fatalf("a declaration was lost: %v %v", off, ok)
	}
}
