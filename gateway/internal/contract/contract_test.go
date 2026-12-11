package contract

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func readFixture(t *testing.T) []byte {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "packages", "contract", "fixtures", "ingest-batch.json"))
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// The fixture is the batch packages/contract parses with the schema the server publishes. A field
// the Go structs do not have fails the decode; a field they write that the fixture lacks fails
// the comparison, so the two sides cannot move apart quietly.
func TestBatchMatchesTheSharedFixture(t *testing.T) {
	raw := readFixture(t)

	var batch Batch
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&batch); err != nil {
		t.Fatalf("the fixture does not decode into Batch: %v", err)
	}

	again, err := json.Marshal(batch)
	if err != nil {
		t.Fatal(err)
	}

	var want, got any
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(again, &got); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(want, got) {
		t.Fatalf("Batch does not write what the fixture holds\nfixture: %s\nbatch:   %s", raw, again)
	}
}

// The round trip above only covers what the fixture holds, so a field added to a struct with
// omitempty would pass it. Every json tag of Batch and of the structs under it has to appear in
// the fixture, which is also what the zod side asserts of its own keys.
func TestFixtureHoldsEveryFieldOfBatch(t *testing.T) {
	var root any
	if err := json.Unmarshal(readFixture(t), &root); err != nil {
		t.Fatal(err)
	}
	var missing []string
	walk(reflect.TypeOf(Batch{}), []any{root}, "batch", &missing)
	if len(missing) > 0 {
		t.Fatalf("the fixture never sets: %s", strings.Join(missing, ", "))
	}
}

func walk(t reflect.Type, seen []any, path string, missing *[]string) {
	for t.Kind() == reflect.Pointer || t.Kind() == reflect.Slice {
		t = t.Elem()
		var items []any
		for _, v := range seen {
			if list, ok := v.([]any); ok {
				items = append(items, list...)
			} else {
				items = append(items, v)
			}
		}
		seen = items
	}
	if t.Kind() != reflect.Struct || t.PkgPath() != reflect.TypeOf(Batch{}).PkgPath() {
		return
	}
	for i := 0; i < t.NumField(); i++ {
		field := t.Field(i)
		name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if name == "" || name == "-" {
			continue
		}
		var values []any
		for _, v := range seen {
			if obj, ok := v.(map[string]any); ok {
				if got, ok := obj[name]; ok {
					values = append(values, got)
				}
			}
		}
		if len(values) == 0 {
			*missing = append(*missing, path+"."+name)
			continue
		}
		walk(field.Type, values, path+"."+name, missing)
	}
}
