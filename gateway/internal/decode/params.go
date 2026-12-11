// Every value a location report carried, by name: the platform keeps them so sensors can be built later.
// Additions the standard names are read as numbers; anything else is kept as hex under its id, never dropped.
package decode

import (
	"encoding/hex"
	"fmt"

	"github.com/assettrackhq/jt808"
)

// Params names a report's raw words and every addition. A known id with the wrong length
// is kept as hex too: a vendor that bent the standard still sent something worth seeing.
func Params(l *jt808.Location) map[string]any {
	out := map[string]any{
		"alarm_word":  l.Alarm,
		"status_word": l.Status,
	}
	statusParams(l.Status, out)
	for _, a := range l.Additions {
		if alarmParams(a.ID, a.Data, out) {
			continue
		}
		if a.ID == 0xEB && vendorItems(a.Data, out) {
			continue
		}
		if !known(a, out) {
			out[fmt.Sprintf("add_0x%02x", a.ID)] = hex.EncodeToString(a.Data)
		}
	}
	return out
}

func known(a jt808.Addition, out map[string]any) bool {
	d := a.Data
	switch {
	case a.ID == jt808.AddMileage && len(d) == 4:
		out["mileage_km"] = mileageKm(d)
	case a.ID == jt808.AddFuel && len(d) == 2:
		out["fuel_l"] = float64(be16(d)) / 10
	case a.ID == jt808.AddSpeed && len(d) == 2:
		out["tacho_speed_kmh"] = float64(be16(d)) / 10
	case a.ID == jt808.AddAlarmEvent && len(d) == 2:
		out["alarm_event_id"] = be16(d)
	case a.ID == jt808.AddExtStatus && len(d) == 4:
		out["ext_status"] = be32(d)
	case a.ID == jt808.AddIOStatus && len(d) == 2:
		out["io_status"] = be16(d)
	case a.ID == jt808.AddAnalog && len(d) == 4:
		// Table 28: bits 0-15 are AD0, bits 16-31 are AD1.
		out["analog_0"] = be16(d[2:])
		out["analog_1"] = be16(d[:2])
	case a.ID == jt808.AddRSSI && len(d) == 1:
		out["rssi"] = d[0]
	case a.ID == jt808.AddSatellites && len(d) == 1:
		out["satellites"] = d[0]
	case a.ID == jt808.AddVideoFaults && len(d) == 4:
		out["video_faults"] = be32(d)
	case a.ID == jt808.AddSignalLost && len(d) == 4:
		out["video_signal_lost"] = be32(d)
	case a.ID == jt808.AddObstructed && len(d) == 4:
		out["video_obstructed"] = be32(d)
	case a.ID == jt808.AddStorageBad && len(d) == 2:
		out["storage_faults"] = be16(d)
	default:
		return false
	}
	return true
}

func be16(b []byte) uint16 { return uint16(b[0])<<8 | uint16(b[1]) }
