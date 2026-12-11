// A dialect read from a file has to behave like a compiled one, and refuse to load when it is wrong.
// What it does not claim must stay unclaimed: a guess in a review queue is worse than a gap.
package decode

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/assettrackhq/jt808"
)

func write(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "dialect.json")
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatalf("write: %v", err)
	}
	return path
}

func TestADialectFromAFileNamesTheEvent(t *testing.T) {
	path := write(t, `{
      "name": "test",
      "additions": [
        { "id": "0xe5", "codeAt": 0, "levelAt": 1, "minLen": 2,
          "codes": { "0x01": "no_seatbelt", "0x02": "smoking" } },
        { "id": "0xe6", "type": "sos", "severity": 5 }
      ]
    }`)
	dial, err := LoadDialect(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if dial.Name() != "test" {
		t.Fatalf("name: %q", dial.Name())
	}

	d := newDecoder()
	d.Dial = []Dialect{dial}
	var unclaimed []uint8
	d.Unknown = func(id uint8, _ []byte, _ Frame) { unclaimed = append(unclaimed, id) }

	res := d.Location("dev", report(t, 0, 0b11, 0,
		jt808.Addition{ID: 0xe5, Data: []byte{0x02, 0x01}},
		jt808.Addition{ID: 0xe6, Data: []byte{0x09}}), 0)

	if len(res.Events) != 2 {
		t.Fatalf("want both additions read, got %+v", res.Events)
	}
	smoking := res.Events[0]
	// Base 2 for smoking, raised by the severe level in the second byte.
	if smoking.Type != "smoking" || smoking.Severity != 3 {
		t.Fatalf("smoking: %+v", smoking)
	}
	if smoking.Source != "dialect/test/0xe5" {
		t.Fatalf("source does not say where the reading came from: %q", smoking.Source)
	}
	if smoking.Detail["raw"] != "0201" {
		t.Fatalf("the bytes did not travel with it: %+v", smoking.Detail)
	}
	if res.Events[1].Type != "sos" || res.Events[1].Severity != 5 {
		t.Fatalf("fixed type: %+v", res.Events[1])
	}
	if len(unclaimed) != 0 {
		t.Fatalf("a claimed addition was also reported unknown: %v", unclaimed)
	}
}

func TestACodeTheFileDoesNotListStaysUnknown(t *testing.T) {
	path := write(t, `{"name":"test","additions":[
      {"id":"0xe5","codeAt":0,"minLen":1,"codes":{"0x01":"no_seatbelt"}}]}`)
	dial, err := LoadDialect(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	d := newDecoder()
	d.Dial = []Dialect{dial}
	var unclaimed []uint8
	d.Unknown = func(id uint8, _ []byte, _ Frame) { unclaimed = append(unclaimed, id) }

	// 0x07 is not in the file, and a body shorter than minLen is not this addition.
	res := d.Location("dev", report(t, 0, 0b11, 0,
		jt808.Addition{ID: 0xe5, Data: []byte{0x07}},
		jt808.Addition{ID: 0xe7, Data: nil}), 0)

	if len(res.Events) != 0 {
		t.Fatalf("something was invented: %+v", res.Events)
	}
	if len(unclaimed) != 2 {
		t.Fatalf("both should have gone to the journal, got %v", unclaimed)
	}
}

func TestABrokenDialectRefusesToLoad(t *testing.T) {
	cases := map[string]string{
		"no name":              `{"additions":[{"id":"0xe5","type":"sos"}]}`,
		"id is not a byte":     `{"name":"t","additions":[{"id":"nope","type":"sos"}]}`,
		"means nothing":        `{"name":"t","additions":[{"id":"0xe5"}]}`,
		"codes with no offset": `{"name":"t","additions":[{"id":"0xe5","codes":{"0x01":"sos"}}]}`,
		"same id twice":        `{"name":"t","additions":[{"id":"0xe5","type":"sos"},{"id":"0xe5","type":"fatigue"}]}`,
		"not json":             `{`,
		"negative codeAt":      `{"name":"t","additions":[{"id":"0xe5","codeAt":-1,"codes":{"0x01":"sos"}}]}`,
		"negative levelAt":     `{"name":"t","additions":[{"id":"0xe5","type":"sos","levelAt":-2}]}`,
		"severity too high":    `{"name":"t","additions":[{"id":"0xe5","type":"sos","severity":6}]}`,
		"negative severity":    `{"name":"t","additions":[{"id":"0xe5","type":"sos","severity":-1}]}`,
		"code is not a number": `{"name":"t","additions":[{"id":"0xe5","codeAt":0,"codes":{"one":"sos"}}]}`,
		"code wider than one":  `{"name":"t","additions":[{"id":"0xe5","codeAt":0,"codes":{"0x0101":"sos"}}]}`,
		"code twice":           `{"name":"t","additions":[{"id":"0xe5","codeAt":0,"codes":{"0x1":"sos","0x01":"fatigue"}}]}`,
	}
	for name, body := range cases {
		if _, err := LoadDialect(write(t, body)); err == nil {
			t.Errorf("%s: loaded anyway", name)
		}
	}
	if _, err := LoadDialect(filepath.Join(t.TempDir(), "missing.json")); err == nil {
		t.Error("a dialect file that is not there has to be an error, not a shrug")
	}
}

// A vendor that numbers its alarms past 255 needs two bytes read as one number. Read as
// one byte, every code in a hundred collapses onto the same event.
func TestATwoByteCodeIsOneNumber(t *testing.T) {
	path := write(t, `{
      "name": "wide",
      "additions": [
        { "id": "0xe8", "codeAt": 0, "codeWidth": 2, "minLen": 2,
          "codes": { "0x0401": "harsh_brake", "0x0c01": "sos" } }
      ]
    }`)
	dial, err := LoadDialect(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	d := newDecoder()
	d.Dial = []Dialect{dial}
	var unclaimed int
	d.Unknown = func(uint8, []byte, Frame) { unclaimed++ }

	res := d.Location("dev", report(t, 0, 0b11, 0,
		jt808.Addition{ID: 0xe8, Data: []byte{0x0c, 0x01}}), 0)
	if len(res.Events) != 1 || res.Events[0].Type != "sos" {
		t.Fatalf("want sos, got %+v", res.Events)
	}

	// 0x0C02 is not in the list, and the low byte alone matching nothing is the point:
	// a one-byte reading would have called this sos as well.
	res = d.Location("dev", report(t, 0, 0b11, 0,
		jt808.Addition{ID: 0xe8, Data: []byte{0x0c, 0x02}}), 0)
	if len(res.Events) != 0 {
		t.Fatalf("an unlisted code was named: %+v", res.Events)
	}
	if unclaimed != 1 {
		t.Fatalf("the unlisted code should have reached the journal once, did %d", unclaimed)
	}
}

func TestACodeWidthTheStandardHasNoNumbersOfIsRefused(t *testing.T) {
	for _, body := range []string{
		`{"name":"wide","additions":[{"id":"0xe8","codeAt":0,"codeWidth":4,"codes":{"0x01":"sos"}}]}`,
		// A width with nowhere to read it from says the writer meant something else.
		`{"name":"wide","additions":[{"id":"0xe8","codeWidth":2,"codes":{"0x0401":"sos"}}]}`,
	} {
		if _, err := LoadDialect(write(t, body)); err == nil {
			t.Fatalf("loaded: %s", body)
		}
	}
}

// A code written as 0x1 or 0xAB is the number it says; matched as typed it would never hit.
func TestACodeIsMatchedByValueNotByHowItWasTyped(t *testing.T) {
	dial, err := LoadDialect(write(t, `{"name":"t","additions":[
      {"id":"0xe5","codeAt":0,"codes":{"0x1":"sos","0xAB":"fatigue","0":"smoking"}}]}`))
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	d := newDecoder()
	d.Dial = []Dialect{dial}
	for code, want := range map[byte]string{0x01: "sos", 0xab: "fatigue", 0x00: "smoking"} {
		res := d.Location("dev", report(t, 0, 0b11, 0, jt808.Addition{ID: 0xe5, Data: []byte{code}}), 0)
		if len(res.Events) != 1 || res.Events[0].Type != want {
			t.Fatalf("code %#x: want %s, got %+v", code, want, res.Events)
		}
	}
}

// A rule built without LoadDialect, or an offset past a short packet, must not take the
// process down: the connection goroutine has no recover.
func TestAnOffsetOutsideThePacketIsNotThisAddition(t *testing.T) {
	neg := -1
	far := 9
	dial := fileDialect{name: "t", rules: map[uint8]Rule{
		0xe5: {id: 0xe5, CodeAt: &neg, CodeWidth: 1, Codes: map[string]string{"0x01": "sos"}},
		0xe6: {id: 0xe6, Type: "sos", LevelAt: &neg},
		0xe7: {id: 0xe7, Type: "sos", LevelAt: &far},
		0xe8: {id: 0xe8, CodeAt: &far, CodeWidth: 2, Codes: map[string]string{"0x0001": "sos"}},
	}}
	f := Frame{Ident: "dev"}
	if _, ok := dial.Event(0xe5, []byte{1, 2}, f); ok {
		t.Error("a negative codeAt claimed an addition")
	}
	if _, ok := dial.Event(0xe6, []byte{1, 2}, f); !ok {
		t.Error("a negative levelAt should leave the level out, not the event")
	}
	if _, ok := dial.Event(0xe7, []byte{1, 2}, f); !ok {
		t.Error("a levelAt past the body should leave the level out, not the event")
	}
	if _, ok := dial.Event(0xe8, []byte{1, 2}, f); ok {
		t.Error("a codeAt past the body claimed an addition")
	}
}
