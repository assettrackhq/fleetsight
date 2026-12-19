// Every device folder of gateway/testdata holds 0x0200 bodies as hex and, beside each, the position
// the gateway must send for it. A protocol is supported when its captures pass.
package decode

import (
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/assettrackhq/jt808"
)

// standard is what every adapter produces under these names, whatever the device.
// position.satellites may be empty, so the expected position holds it or does not.
var standard = []string{
	"ident", "timestamp", "receivedAt",
	"position.latitude", "position.longitude", "position.altitude",
	"position.speed", "position.direction",
}

// The folder names the profile the device runs; a folder that names none is read as plain
// JT/T 808, 1078 and T/JSATL12. testdata/jt808 is built to the letter of the standards, one
// of every addition they define; testdata/streamax-bus is a report a terminal sent.
func TestCapturesBecomeTheStandardFixAndRawParameters(t *testing.T) {
	bodies, err := filepath.Glob(filepath.Join("..", "..", "testdata", "*", "*.hex"))
	if err != nil || len(bodies) == 0 {
		t.Fatalf("no captures: %v", err)
	}
	for _, path := range bodies {
		device := filepath.Base(filepath.Dir(path))
		if device == "n9m" {
			// N9M carries JSON and a binary position frame, not 0x0200 bodies.
			continue
		}
		t.Run(device+"/"+filepath.Base(path), func(t *testing.T) {
			text, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			raw, err := hex.DecodeString(strings.TrimSpace(string(text)))
			if err != nil {
				t.Fatal(err)
			}
			var l jt808.Location
			if err := l.Decode(raw); err != nil {
				t.Fatalf("the capture does not decode: %v", err)
			}
			d := newDecoder()
			d.Profile = func(string) Profile { return Profiles[device] }
			sent, err := json.Marshal(d.Location("capture", &l, 0).Position)
			if err != nil {
				t.Fatal(err)
			}
			var got, want map[string]any
			if err := json.Unmarshal(sent, &got); err != nil {
				t.Fatal(err)
			}
			for _, name := range standard {
				if _, ok := got[name]; !ok {
					t.Errorf("the standard parameter %s is missing", name)
				}
			}
			if _, ok := got["params"].(map[string]any)["position.valid"]; !ok {
				t.Error("position.valid is missing")
			}
			expected, err := os.ReadFile(strings.TrimSuffix(path, ".hex") + ".json")
			if err != nil {
				t.Fatalf("%v\nthe gateway sends: %s", err, sent)
			}
			if err := json.Unmarshal(expected, &want); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("the position differs from the one beside the capture\nsent: %s", sent)
			}
		})
	}
}
