// The per-device profile selector: who runs which dialect, in what order, and what a wrong name does.
package ingest

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestADeviceGetsTheProfileItsListNames(t *testing.T) {
	p, err := NewProfiles(map[string][]string{
		"jimi":         {"358001", "358002"},
		"streamax-bus": {"2080229926"},
	}, nil, "")
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	for ident, want := range map[string]string{
		"358001":     "jimi",
		"2080229926": "streamax-bus",
	} {
		got := p.For(ident)
		if got == nil || got.Name() != want {
			t.Fatalf("%s got %v, want %s", ident, got, want)
		}
	}
	// A camera no list names is read as plain 808, which is what an unprofiled camera is.
	if got := p.For("999"); got != nil {
		t.Fatalf("an unnamed camera got %s", got.Name())
	}
}

func TestTheDefaultCoversEveryCameraNoListNames(t *testing.T) {
	p, err := NewProfiles(map[string][]string{"streamax-bus": {"2080229926"}}, nil, "jimi")
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	if got := p.For("999"); got == nil || got.Name() != "jimi" {
		t.Fatalf("default: %v", got)
	}
	// A list still wins over the default: the default is the rest of the fleet, not all.
	if got := p.For("2080229926"); got == nil || got.Name() != "streamax-bus" {
		t.Fatalf("list lost to the default: %v", got)
	}
}

// A camera named under two profiles is a mistake in configuration. The point is not which
// profile wins but that the same one wins on every start, so the mistake is reproducible.
func TestACameraNamedTwiceGetsTheSameProfileEveryTime(t *testing.T) {
	cfg := map[string][]string{"jimi": {"358001"}, "streamax-bus": {"358001"}}
	first, err := NewProfiles(cfg, nil, "")
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	for range 20 {
		p, err := NewProfiles(cfg, nil, "")
		if err != nil {
			t.Fatalf("build: %v", err)
		}
		if p.For("358001").Name() != first.For("358001").Name() {
			t.Fatalf("the winner changed between builds")
		}
	}
}

func TestAProfileNameNoBuildKnowsFailsAtStart(t *testing.T) {
	for _, cfg := range []func() (*Profiles, error){
		func() (*Profiles, error) { return NewProfiles(map[string][]string{"howen": {"1"}}, nil, "") },
		func() (*Profiles, error) { return NewProfiles(nil, map[string]string{"howen": "/x"}, "") },
		func() (*Profiles, error) { return NewProfiles(nil, nil, "howen") },
	} {
		p, err := cfg()
		if err == nil {
			t.Fatalf("a fleet would have run as plain 808: %v", p.Describe())
		}
		// The error names what this build does have, because the reader is about to
		// guess at the spelling otherwise.
		if !strings.Contains(err.Error(), "jimi") {
			t.Fatalf("the error does not say what is available: %v", err)
		}
	}
}

func TestAProfileReadsItsDeviceNumbersFromItsFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "jimi.txt")
	if err := os.WriteFile(path, []byte("358001\n# a note\n\n358002\n"), 0o644); err != nil {
		t.Fatalf("fixture: %v", err)
	}
	p, err := NewProfiles(nil, map[string]string{"jimi": path}, "")
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	if got := p.For("358002"); got == nil || got.Name() != "jimi" {
		t.Fatalf("file: %v", got)
	}
	if got := p.For("999"); got != nil {
		t.Fatalf("a camera the file does not name got %s", got.Name())
	}
}

// A profile named with neither a file nor a device number would otherwise claim the whole
// fleet, because an empty allowlist allows everything.
func TestAProfileWithNoCamerasClaimsNone(t *testing.T) {
	p, err := NewProfiles(map[string][]string{"jimi": {}}, nil, "")
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	if got := p.For("358001"); got != nil {
		t.Fatalf("an empty list claimed a camera: %s", got.Name())
	}
}
