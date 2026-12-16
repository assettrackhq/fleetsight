package mapping

import (
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/teltonika"
)

func TestLoadIOFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "io.json")
	write := `[
		{"id": 270, "name": "fuel.level.1", "as": "deci"},
		{"id": 66, "name": "custom.voltage", "as": "value"}
	]`
	if err := os.WriteFile(path, []byte(write), 0o600); err != nil {
		t.Fatal(err)
	}
	tab, err := LoadIOFile(path, Default())
	if err != nil {
		t.Fatalf("LoadIOFile: %v", err)
	}
	r := &teltonika.Record{IOs: []teltonika.IO{
		{ID: 270, Width: 1, Value: 123},
		{ID: 66, Width: 1, Value: 5},
		{ID: 239, Width: 1, Value: 1},
	}}
	pos, _ := tab.Map("id", r, "live", time.Unix(0, 0))
	if got, ok := pos.Params["fuel.level.1"].(float64); !ok || math.Abs(got-12.3) > 1e-9 {
		t.Errorf("fuel.level.1 = %v, want 12.3", pos.Params["fuel.level.1"])
	}
	if got, ok := pos.Params["custom.voltage"].(float64); !ok || got != 5 {
		t.Errorf("custom.voltage = %v, want 5", pos.Params["custom.voltage"])
	}
	if _, ok := pos.Params["external.powersource.voltage"]; ok {
		t.Error("overridden built-in id 66 kept its old name")
	}
	if _, ok := pos.Params["engine.ignition.status"]; !ok {
		t.Error("untouched built-in id 239 missing")
	}
}

func TestLoadIOFileErrors(t *testing.T) {
	dir := t.TempDir()
	write := func(name, body string) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	missing := filepath.Join(dir, "absent.json")
	cases := []struct {
		name string
		path string
		body string
	}{
		{"unreadable", missing, ""},
		{"bad json", write("bad.json", `[{`), ""},
		{"id zero", write("zero.json", `[{"id": 0, "name": "a.b"}]`), ""},
		{"id missing", write("noid.json", `[{"name": "a.b"}]`), ""},
		{"bad name", write("name.json", `[{"id": 300, "name": "Bad"}]`), ""},
		{"unknown as", write("as.json", `[{"id": 300, "name": "a.b", "as": "centi"}]`), ""},
		{"duplicate", write("dup.json", `[{"id": 300, "name": "a.b"}, {"id": 300, "name": "c.d"}]`), ""},
		{"empty", write("empty.json", `[]`), ""},
		{"unknown key", write("key.json", `[{"id": 300, "name": "a.b", "scale": 0.1}]`), ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := LoadIOFile(tc.path, Default())
			if err == nil {
				t.Fatal("want error, got nil")
			}
			if !strings.Contains(err.Error(), tc.path) {
				t.Errorf("error %q does not contain path %q", err, tc.path)
			}
		})
	}
}

func TestZeroTableMapsBuiltIn(t *testing.T) {
	var tab Table
	r := &teltonika.Record{IOs: []teltonika.IO{{ID: 239, Width: 1, Value: 1}}}
	pos, _ := tab.Map("id", r, "live", time.Unix(0, 0))
	if _, ok := pos.Params["engine.ignition.status"]; !ok {
		t.Errorf("params = %v, want engine.ignition.status", pos.Params)
	}
}
