package mapping

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/teltonika"
)

func TestFMC6xxProfile(t *testing.T) {
	received := time.Unix(0, 0)
	record := func(id uint16, v uint64) *teltonika.Record {
		return &teltonika.Record{GPS: fixGPS, IOs: []teltonika.IO{{ID: id, Width: 1, Value: v}}}
	}

	pos, _ := fmc6xx().Map("id", record(71, 2), "live", received)
	eq(t, "position.valid", pos.Params["position.valid"], false)
	eq(t, "gnss.state.enum", pos.Params["gnss.state.enum"], 2.0)

	pos, _ = fmc6xx().Map("id", record(71, 3), "live", received)
	eq(t, "position.valid", pos.Params["position.valid"], true)

	pos, _ = fmc6xx().Map("id", record(85, 1200), "live", received)
	eq(t, "teltonika.85", pos.Params["teltonika.85"], 1200.0)
	eq(t, "can.engine.rpm absent", pos.Params["can.engine.rpm"], nil)

	pos, _ = Default().Map("id", record(85, 1200), "live", received)
	eq(t, "can.engine.rpm", pos.Params["can.engine.rpm"], 1200.0)
}

func TestFMC6xxLoadIOFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "io.json")
	if err := os.WriteFile(path, []byte(`[{"id": 85, "name": "fms.engine.rpm"}]`), 0o600); err != nil {
		t.Fatal(err)
	}
	tab, err := LoadIOFile(path, fmc6xx())
	if err != nil {
		t.Fatalf("LoadIOFile: %v", err)
	}
	r := &teltonika.Record{
		GPS: fixGPS,
		IOs: []teltonika.IO{
			{ID: 71, Width: 1, Value: 2},
			{ID: 85, Width: 1, Value: 1200},
		},
	}
	pos, _ := tab.Map("id", r, "live", time.Unix(0, 0))
	eq(t, "position.valid", pos.Params["position.valid"], false)
	eq(t, "gnss.state.enum", pos.Params["gnss.state.enum"], 2.0)
	eq(t, "fms.engine.rpm", pos.Params["fms.engine.rpm"], 1200.0)
}
