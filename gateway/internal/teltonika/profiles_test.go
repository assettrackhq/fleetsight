package teltonika

import (
	"testing"
	"time"

	tlt "github.com/assettrackhq/teltonika"
)

func mapIO(t *testing.T, p *Profiles, imei string, id uint16, value uint64) map[string]any {
	t.Helper()
	r := record(1000)
	r.IOs = []tlt.IO{{ID: id, Width: 1, Value: value}}
	pos, _ := p.For(imei).Map(imei, &r, "live", time.Unix(0, 0))
	return pos.Params
}

func TestProfiles(t *testing.T) {
	p, err := NewProfiles(map[string][]string{"fmc6xx": {"111"}}, nil)
	if err != nil {
		t.Fatalf("NewProfiles: %v", err)
	}
	if got := p.Describe(); got != "fmc6xx" {
		t.Errorf("Describe = %q, want fmc6xx", got)
	}
	if fmc := mapIO(t, p, "111", 71, 2); fmc["position.valid"] != false {
		t.Errorf("For(111) IO 71=2: position.valid = %v, want false", fmc["position.valid"])
	}
	if def := mapIO(t, p, "222", 71, 2); def["position.valid"] != true {
		t.Errorf("For(222) IO 71=2: position.valid = %v, want true", def["position.valid"])
	}
}

func TestProfilesUnknownName(t *testing.T) {
	if _, err := NewProfiles(map[string][]string{"jimi": {"111"}}, nil); err == nil {
		t.Fatal("want error for unknown profile, got nil")
	}
}
