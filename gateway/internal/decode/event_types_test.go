package decode

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// Every type a decoder can put on the wire, read from the tables the decoders themselves use,
// must be in the contract's catalog: a name the platform does not know is an event it files
// under nothing. An emitter that raises a type from anywhere but these tables escapes this test.
func TestEveryEmittedTypeIsInTheCatalog(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "packages", "contract", "fixtures", "event-types.json"))
	if err != nil {
		t.Fatal(err)
	}
	var list []string
	if err := json.Unmarshal(raw, &list); err != nil {
		t.Fatal(err)
	}
	catalog := map[string]bool{}
	for _, k := range list {
		catalog[k] = true
	}

	emitted := map[string]string{} // type -> where it comes from, for the failure message
	add := func(kind, from string) {
		if _, seen := emitted[kind]; !seen {
			emitted[kind] = from
		}
	}
	tables := map[string]map[uint8]string{
		"jsatl adasTypes": adasTypes, "jsatl dmsTypes": dmsTypes, "jsatl bsdTypes": bsdTypes,
		"jsatl harshTypes": harshTypes, "jsatl unnamed": unnamed,
	}
	for name, table := range tables {
		for code, kind := range table {
			add(kind, fmt.Sprintf("%s[%#02x]", name, code))
		}
	}
	for code, kind := range jimiAlarms {
		add(kind, fmt.Sprintf("jimiAlarms[%#04x]", code))
	}
	for _, a := range alarmBitTypes {
		add(a.kind, fmt.Sprintf("alarmBitTypes[bit %d]", a.bit))
	}
	for code, kind := range howenAlarms {
		add(kind, fmt.Sprintf("howenAlarms[%d]", code))
	}
	for sub, kind := range howenInputs {
		add(kind, fmt.Sprintf("howenInputs[%d]", sub))
	}
	for sub, kind := range howenDriving {
		add(kind, fmt.Sprintf("howenDriving[%d]", sub))
	}
	for code, kind := range n9mAlarms {
		add(kind, fmt.Sprintf("n9mAlarms[%d]", code))
	}
	add(busFatigue, "streamax busFatigue")
	add(obstructedType, "video obstructedType")

	files, err := filepath.Glob(filepath.Join("..", "..", "dialects", "*.json"))
	if err != nil || len(files) == 0 {
		t.Fatalf("no dialect files found: %v", err)
	}
	for _, path := range files {
		d, err := LoadDialect(path)
		if err != nil {
			t.Fatal(err)
		}
		for id, r := range d.(fileDialect).rules {
			if r.Type != "" {
				add(r.Type, fmt.Sprintf("%s addition %#02x", filepath.Base(path), id))
			}
			for code, kind := range r.Codes {
				add(kind, fmt.Sprintf("%s addition %#02x code %s", filepath.Base(path), id, code))
			}
		}
	}

	for kind, from := range emitted {
		if !catalog[kind] {
			t.Errorf("%q from %s is not in packages/contract/fixtures/event-types.json", kind, from)
		}
	}
}
