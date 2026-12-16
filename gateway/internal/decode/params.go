// Every value a location report carried beside the fix, under the names docs/devices.md lists.
// What is mapped takes a name no protocol owns; anything else is kept as hex under jt808.0xNN, never dropped.
package decode

import (
	"encoding/hex"
	"fmt"

	"github.com/assettrackhq/jt808"
)

// Params names a report's raw words and every addition. A known id with the wrong length
// is kept as hex too: a vendor that bent the standard still sent something worth seeing.
// An id the device's profile claims means something else on that device, so it never takes
// the standard's name: it stays hex under its id until the profile's meaning is mapped.
func Params(l *jt808.Location, prof Profile) map[string]any {
	out := map[string]any{
		"alarm.bitmask":  l.Alarm,
		"status.bitmask": l.Status,
	}
	statusParams(l.Status, out)
	for _, a := range l.Additions {
		claimed := prof != nil && prof.Claims(a.ID)
		if !claimed && alarmParams(a.ID, a.Data, out) {
			continue
		}
		if !claimed && a.ID == 0xEB && vendorItems(a.Data, out) {
			continue
		}
		if claimed || !known(a, out) {
			out[fmt.Sprintf("jt808.0x%02x", a.ID)] = hex.EncodeToString(a.Data)
		}
	}
	return out
}

func known(a jt808.Addition, out map[string]any) bool {
	d := a.Data
	switch {
	case a.ID == jt808.AddMileage && len(d) == 4:
		out["vehicle.mileage"] = mileageKm(d)
	case a.ID == jt808.AddFuel && len(d) == 2:
		out["fuel.volume"] = float64(be16(d)) / tenths
	case a.ID == jt808.AddSpeed && len(d) == 2:
		out["tachograph.speed"] = float64(be16(d)) / tenths
	case a.ID == jt808.AddAlarmEvent && len(d) == 2:
		out["alarm.event.id"] = be16(d)
	case a.ID == jt808.AddExtStatus && len(d) == 4:
		out["vehicle.signal.bitmask"] = be32(d)
	case a.ID == jt808.AddIOStatus && len(d) == 2:
		out["io.bitmask"] = be16(d)
	case a.ID == jt808.AddAnalog && len(d) == 4:
		// Table 28: bits 0-15 are AD0, bits 16-31 are AD1.
		out["ain.0"] = be16(d[2:])
		out["ain.1"] = be16(d[:2])
	case a.ID == jt808.AddRSSI && len(d) == 1:
		out["gsm.signal.level"] = d[0]
	case a.ID == jt808.AddSatellites && len(d) == 1:
		// The standard field position.satellites carries it.
	case a.ID == jt808.AddVideoFaults && len(d) == 4:
		out["video.alarm.bitmask"] = be32(d)
	case a.ID == jt808.AddSignalLost && len(d) == 4:
		out["video.signal.lost.bitmask"] = be32(d)
	case a.ID == jt808.AddObstructed && len(d) == 4:
		out["video.obstructed.bitmask"] = be32(d)
	case a.ID == jt808.AddStorageBad && len(d) == 2:
		out["storage.fault.bitmask"] = be16(d)
	default:
		return false
	}
	return true
}

func be16(b []byte) uint16 { return uint16(b[0])<<8 | uint16(b[1]) }
