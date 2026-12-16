package clock

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

var shanghai = time.FixedZone("GMT+8", 8*3600)

func TestAPinOutranksADeclarationUntilReleased(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	b, _ := Open(path)
	var told []string
	b.Changed = func(ident string, offset time.Duration, source Source) {
		told = append(told, ident+" "+offset.String()+" "+string(source))
	}
	b.Declare("cam", 2*time.Hour)
	one := time.Hour
	if err := b.Pin("cam", &one); err != nil {
		t.Fatal(err)
	}
	b.Declare("cam", 3*time.Hour)
	if off, source, _ := b.State("cam"); off != time.Hour || source != Pinned {
		t.Fatalf("a declaration moved a pin: %v %v", off, source)
	}
	again, _ := Open(path)
	if off, source, _ := again.State("cam"); off != time.Hour || source != Pinned {
		t.Fatalf("after a restart: %v %v", off, source)
	}
	if err := b.Pin("cam", nil); err != nil {
		t.Fatal(err)
	}
	if off, source, _ := b.State("cam"); off != 3*time.Hour || source != Declared {
		t.Fatalf("after release: %v %v, want the camera's last declaration", off, source)
	}
	want := []string{"cam 2h0m0s declared", "cam 1h0m0s pinned", "cam 3h0m0s declared"}
	if fmt.Sprint(told) != fmt.Sprint(want) {
		t.Fatalf("told %v, want %v", told, want)
	}
}

func TestOnlyWholeQuarterHoursInsideTheZonesAreTaken(t *testing.T) {
	b, _ := Open("")
	for _, bad := range []time.Duration{7 * time.Minute, 15 * time.Hour, -13 * time.Hour} {
		if err := b.Pin("cam", &bad); err == nil {
			t.Errorf("pinned %v", bad)
		}
		b.Declare("cam", bad)
	}
	if _, ok := b.Offset("cam"); ok {
		t.Fatal("an impossible zone was kept")
	}
	nepal := 5*time.Hour + 45*time.Minute
	if err := b.Pin("cam", &nepal); err != nil {
		t.Fatal(err)
	}
	if name := b.Loc("cam", shanghai).String(); name != "UTC+05:45" {
		t.Fatalf("zone %q", name)
	}
}

func TestACameraWithNothingCertainIsReadInTheDefault(t *testing.T) {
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

// The build before this one guessed zones from traffic and wrote them as a bare number or a
// "learned" key. A guess is not kept: the camera goes back to the default until it is pinned
// or declares its zone.
func TestGuessesFromAnOlderFileAreDropped(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clocks.json")
	old := `{"2081107352":3600,"2080229926":{"learned":28800},"pinned-cam":{"pinned":7200}}`
	if err := os.WriteFile(path, []byte(old), 0o644); err != nil {
		t.Fatal(err)
	}
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, ident := range []string{"2081107352", "2080229926"} {
		if _, ok := b.Offset(ident); ok {
			t.Errorf("%s kept a guessed zone", ident)
		}
	}
	if off, source, _ := b.State("pinned-cam"); off != 2*time.Hour || source != Pinned {
		t.Fatalf("a pin from the older file was lost: %v %v", off, source)
	}
}
