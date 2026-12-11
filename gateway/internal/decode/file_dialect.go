// A vendor dialect described in a file instead of compiled in: id, where the code sits, what it means.
// The factory has sent no spec, so the shape of the unknown is read out of the raw journal and written here.
package decode

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"strconv"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// Rule says what one vendor addition carries. Either it always means one thing, or a byte
// inside it names which thing — both shapes turn up in the vendor extensions we have seen.
type Rule struct {
	// ID is the addition number, written the way the standard writes it: "0xe5".
	ID string `json:"id"`
	// Type is the contract event this addition always means. Leave it out when Codes does.
	Type string `json:"type"`
	// CodeAt is where the sub-type sits and Codes maps its values to event types. A key
	// is written the way the standard writes a number of that width: "0x01" for one byte,
	// "0x0c01" for two.
	CodeAt *int              `json:"codeAt"`
	Codes  map[string]string `json:"codes"`
	// CodeWidth is how many bytes the sub-type spans, 1 or 2, big-endian as every number
	// in the standard is. Left out it is 1, which fits every dialect written so far; a
	// vendor that numbers its alarms past 255 needs 2, and reading those two bytes as one
	// collapses every code in a hundred onto the same event.
	CodeWidth int `json:"codeWidth"`
	// LevelAt is the byte where 0x01 means the severe one of the standard's two levels.
	LevelAt *int `json:"levelAt"`
	// Severity overrides the product's own table for this addition. 0 leaves it alone.
	Severity int `json:"severity"`
	// MinLen is the shortest body that can be read. A shorter one is not this addition.
	MinLen int `json:"minLen"`

	id uint8
}

// Spec is a whole dialect: a name for the logs and the additions it claims.
type Spec struct {
	Name  string `json:"name"`
	Rules []Rule `json:"additions"`
}

type fileDialect struct {
	name  string
	rules map[uint8]Rule
}

// LoadDialect reads a dialect from a JSON file. An unreadable file is an error rather than
// a warning: a gateway that quietly runs without the dialect it was given drops events and
// says nothing, which is the failure this whole file exists to make impossible.
func LoadDialect(path string) (Dialect, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("dialect %s: %w", path, err)
	}
	var spec Spec
	if err := json.Unmarshal(raw, &spec); err != nil {
		return nil, fmt.Errorf("dialect %s: %w", path, err)
	}
	if spec.Name == "" {
		return nil, fmt.Errorf("dialect %s: it needs a name", path)
	}
	d := fileDialect{name: spec.Name, rules: map[uint8]Rule{}}
	for i, r := range spec.Rules {
		n, err := strconv.ParseUint(r.ID, 0, 8)
		if err != nil {
			return nil, fmt.Errorf("dialect %s: addition %d has id %q: %w", path, i, r.ID, err)
		}
		if r.Type == "" && len(r.Codes) == 0 {
			return nil, fmt.Errorf("dialect %s: addition %s says nothing about what it means", path, r.ID)
		}
		if (r.CodeAt == nil) != (len(r.Codes) == 0) {
			return nil, fmt.Errorf("dialect %s: addition %s needs codeAt and codes together", path, r.ID)
		}
		switch {
		case r.CodeWidth == 0:
			r.CodeWidth = 1
		case r.CodeWidth != 1 && r.CodeWidth != 2:
			return nil, fmt.Errorf("dialect %s: addition %s has codeWidth %d, which is 1 or 2", path, r.ID, r.CodeWidth)
		case r.CodeAt == nil:
			return nil, fmt.Errorf("dialect %s: addition %s has codeWidth and no codeAt", path, r.ID)
		}
		if r.CodeAt != nil && *r.CodeAt < 0 {
			return nil, fmt.Errorf("dialect %s: addition %s has codeAt %d, which is a byte offset from 0", path, r.ID, *r.CodeAt)
		}
		if r.LevelAt != nil && *r.LevelAt < 0 {
			return nil, fmt.Errorf("dialect %s: addition %s has levelAt %d, which is a byte offset from 0", path, r.ID, *r.LevelAt)
		}
		if r.Severity < 0 || r.Severity > maxSeverity {
			return nil, fmt.Errorf("dialect %s: addition %s has severity %d, which is 1 to %d", path, r.ID, r.Severity, maxSeverity)
		}
		codes, err := canonicalCodes(r.Codes, r.CodeWidth)
		if err != nil {
			return nil, fmt.Errorf("dialect %s: addition %s: %w", path, r.ID, err)
		}
		r.Codes = codes
		r.id = uint8(n)
		if _, twice := d.rules[r.id]; twice {
			return nil, fmt.Errorf("dialect %s: addition %s is described twice", path, r.ID)
		}
		d.rules[r.id] = r
	}
	return d, nil
}

// maxSeverity is the top of the contract's 1 to 5 scale.
const maxSeverity = 5

// canonicalCodes rewrites each key into the form Event looks codes up by: "0x" and as many
// hex digits as the width has nibbles. "0xAB" and "0x1" are the numbers they say, and left as
// typed they would never match anything.
func canonicalCodes(codes map[string]string, width int) (map[string]string, error) {
	if len(codes) == 0 {
		return codes, nil
	}
	out := make(map[string]string, len(codes))
	for key, kind := range codes {
		n, err := strconv.ParseUint(key, 0, 8*width)
		if err != nil {
			return nil, fmt.Errorf("code %q is not a %d-byte number: %w", key, width, err)
		}
		canon := codeKey(n, width)
		if _, twice := out[canon]; twice {
			return nil, fmt.Errorf("code %s is described twice", canon)
		}
		out[canon] = kind
	}
	return out, nil
}

func codeKey(n uint64, width int) string { return fmt.Sprintf("%#0*x", 2*width, n) }

func (d fileDialect) Name() string { return d.name }

// Event reads one addition against the rule for it. Anything the rule does not cover is
// handed back as unclaimed, so it lands in the raw journal instead of becoming a guess.
func (d fileDialect) Event(id uint8, data []byte, f Frame) (contract.Event, bool) {
	r, ok := d.rules[id]
	if !ok || len(data) < r.MinLen {
		return contract.Event{}, false
	}

	kind := r.Type
	if r.CodeAt != nil {
		at := *r.CodeAt
		if at < 0 || at+r.CodeWidth > len(data) {
			return contract.Event{}, false
		}
		var n uint64
		for _, b := range data[at : at+r.CodeWidth] {
			n = n<<8 | uint64(b)
		}
		kind, ok = r.Codes[codeKey(n, r.CodeWidth)]
		if !ok {
			return contract.Event{}, false
		}
	}

	var level byte
	if r.LevelAt != nil && *r.LevelAt >= 0 && *r.LevelAt < len(data) {
		level = data[*r.LevelAt]
	}
	sev := r.Severity
	if sev == 0 {
		sev = severity(kind, level)
	}

	// No alarm number: a vendor addition is not something 0x9208 can ask for files about.
	// The key is what makes a redelivered batch land once, so it is the event itself.
	key := fmt.Sprintf("%s:%s:%d", f.Ident, kind, f.OccurredAt.UnixMilli())
	e := f.event(key, kind, fmt.Sprintf("dialect/%s/%#02x", d.name, id), sev)
	// The bytes travel with the event while a dialect is young: the first weeks are spent
	// checking that what was written in the file is what the camera meant.
	e.Detail = map[string]any{"raw": hex.EncodeToString(data)}
	return e, true
}
