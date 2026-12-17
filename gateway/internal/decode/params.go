// Every value a location report carried beside the fix, under jt808.<native id> and as sent.
// Nothing is renamed or rescaled: a standard addition at its standard width is the integer it
// holds, anything else is hex under jt808.0xNN, never dropped.
package decode

import (
	"encoding/hex"
	"fmt"

	"github.com/assettrackhq/jt808"
)

// width is each standard addition's length in bytes (table 27 and JT/T 1078 table 13).
var width = map[uint8]int{
	jt808.AddMileage: 4, jt808.AddFuel: 2, jt808.AddSpeed: 2, jt808.AddAlarmEvent: 2,
	jt808.AddExtStatus: 4, jt808.AddIOStatus: 2, jt808.AddAnalog: 4, jt808.AddRSSI: 1,
	jt808.AddVideoFaults: 4, jt808.AddSignalLost: 4, jt808.AddObstructed: 4, jt808.AddStorageBad: 2,
}

// Params carries a report's raw words and every addition. A known id with the wrong length
// is kept as hex: a vendor that bent the standard still sent something worth seeing. An id
// the device's profile claims means something else on that device, so it stays hex too.
func Params(l *jt808.Location, prof Profile) map[string]any {
	out := map[string]any{
		"position.valid": l.Fix(),
		"jt808.alarm":    uint64(l.Alarm),
		"jt808.status":   uint64(l.Status),
	}
	for _, a := range l.Additions {
		claimed := prof != nil && prof.Claims(a.ID)
		if !claimed && a.ID == jt808.AddSatellites && len(a.Data) == 1 {
			continue // the basic field position.satellites carries it
		}
		if !claimed && a.ID == 0xEB && vendorItems(a.Data, out) {
			continue
		}
		key := fmt.Sprintf("jt808.0x%02x", a.ID)
		if n, ok := width[a.ID]; ok && !claimed && len(a.Data) == n {
			out[key] = beUint(a.Data)
			continue
		}
		out[key] = hex.EncodeToString(a.Data)
	}
	return out
}

func beUint(b []byte) uint64 {
	var v uint64
	for _, c := range b {
		v = v<<8 | uint64(c)
	}
	return v
}

func be16(b []byte) uint16 { return uint16(b[0])<<8 | uint16(b[1]) }

// vendorItems splits the 0xEB addition many cameras send: a run of items, each a length
// (counting the two-byte id), an id and a value. The ids are the maker's, so the values
// stay hex under their id. False when the bytes do not add up to whole items.
func vendorItems(data []byte, out map[string]any) bool {
	found := map[string]any{}
	for len(data) > 0 {
		if len(data) < 4 {
			return false
		}
		n := int(be16(data))
		if n < 2 || len(data) < 2+n {
			return false
		}
		found[fmt.Sprintf("jt808.0xeb_0x%04x", be16(data[2:]))] = hex.EncodeToString(data[4 : 2+n])
		data = data[2+n:]
	}
	for k, v := range found {
		out[k] = v
	}
	return true
}
