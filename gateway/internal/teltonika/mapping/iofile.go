package mapping

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
)

var ioName = regexp.MustCompile(`^[a-z0-9]+(\.[a-z0-9]+)+$`)

type ioFileRow struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
	As   string `json:"as"`
}

// LoadIOFile reads extra IO rows from a JSON file, overriding any built-in row with the same id.
func LoadIOFile(path string, base Table) (Table, error) {
	if base.rows == nil {
		base = Default()
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return Table{}, fmt.Errorf("io file %s: %w", path, err)
	}
	var file []ioFileRow
	dec := json.NewDecoder(bytes.NewReader(data))
	// A misspelt key would otherwise leave its row reading the value as sent, without a word.
	dec.DisallowUnknownFields()
	if err := dec.Decode(&file); err != nil {
		return Table{}, fmt.Errorf("io file %s: %w", path, err)
	}
	if len(file) == 0 {
		return Table{}, fmt.Errorf("io file %s: empty list", path)
	}
	rows := make(map[uint16]ioRow, len(base.rows)+len(file))
	for id, row := range base.rows {
		rows[id] = row
	}
	seen := make(map[uint16]bool, len(file))
	for _, r := range file {
		if r.ID <= 0 || r.ID > 65535 {
			return Table{}, fmt.Errorf("io file %s: id %d: must be 1..65535", path, r.ID)
		}
		id := uint16(r.ID)
		if seen[id] {
			return Table{}, fmt.Errorf("io file %s: id %d: duplicate", path, r.ID)
		}
		if !ioName.MatchString(r.Name) {
			return Table{}, fmt.Errorf("io file %s: id %d: bad name %q", path, r.ID, r.Name)
		}
		conv, ok := ioConversion(r.As)
		if !ok {
			return Table{}, fmt.Errorf("io file %s: id %d: unknown as %q", path, r.ID, r.As)
		}
		seen[id] = true
		rows[id] = ioRow{name: r.Name, conv: conv}
	}
	return Table{rows: rows, gnss: base.gnss, fixed: base.fixed}, nil
}

func ioConversion(as string) (conversion, bool) {
	switch as {
	case "", "value":
		return asSent, true
	case "milli":
		return milli, true
	case "deci":
		return deci, true
	case "truth":
		return truth, true
	case "signed_deci":
		return signedDeci, true
	case "signed_centi":
		return signedCenti, true
	default:
		return 0, false
	}
}
