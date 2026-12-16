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
	p, err := NewProfiles(map[string][]string{"fmc6xx": {"111"}}, nil, "")
	if err != nil {
		t.Fatalf("NewProfiles: %v", err)
	}
	if got := p.Describe(); got != "fmc6xx" {
		t.Errorf("Describe = %q, want fmc6xx", got)
	}
	fmc := mapIO(t, p, "111", 85, 1200)
	if fmc["teltonika.85"] != 1200.0 {
		t.Errorf("For(111) IO 85 = %v, want teltonika.85=1200", fmc["teltonika.85"])
	}
	if _, ok := fmc["can.engine.rpm"]; ok {
		t.Error("For(111) unexpectedly mapped IO 85 to can.engine.rpm")
	}
	def := mapIO(t, p, "222", 85, 1200)
	if def["can.engine.rpm"] != 1200.0 {
		t.Errorf("For(222) IO 85 = %v, want can.engine.rpm=1200", def["can.engine.rpm"])
	}
}

func TestProfilesUnknownName(t *testing.T) {
	if _, err := NewProfiles(map[string][]string{"jimi": {"111"}}, nil, ""); err == nil {
		t.Fatal("want error for unknown profile, got nil")
	}
}
