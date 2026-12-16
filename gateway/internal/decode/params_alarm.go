package decode

import (
	"encoding/hex"
	"fmt"
	"sort"
	"strings"

	"github.com/assettrackhq/jt808/jsatl"
)

// alarmPrefix names the four T/JSATL12 alarm additions in a report's parameters.
var alarmPrefix = map[uint8]string{
	jsatl.ExtADAS: "adas", jsatl.ExtDMS: "dms", jsatl.ExtBSD: "bsd", jsatl.ExtHarsh: "harsh",
}

// alarmTypeNames is every code the standard's tables name, plus the vendor codes seen in the
// field. A code outside it is shown as its number.
var alarmTypeNames = map[uint8]map[uint8]string{
	jsatl.ExtADAS: {
		0x01: "forward collision", 0x02: "lane departure", 0x03: "tailgating", 0x04: "pedestrian",
		0x05: "frequent lane change", 0x06: "road sign over limit", 0x07: "obstacle",
		0x08: "module fault", 0x10: "road sign recognised", 0x11: "snapshot",
	},
	jsatl.ExtDMS: {
		0x01: "fatigue", 0x02: "phone", 0x03: "smoking", 0x04: "distraction", 0x05: "no driver",
		0x06: "hands off wheel", 0x07: "module fault", 0x10: "snapshot", 0x11: "driver changed",
		dmsLensBlocked: "lens blocked",
	},
	jsatl.ExtBSD: {0x01: "rear", 0x02: "rear left", 0x03: "rear right"},
	jsatl.ExtHarsh: {
		0x01: "harsh acceleration", 0x02: "harsh braking", 0x03: "harsh cornering", 0x04: "idling",
		0x05: "stall", 0x06: "coasting in neutral", 0x07: "engine over-rev",
	},
}

var alarmFlags = map[uint8]string{
	jsatl.FlagUnavailable: "none", jsatl.FlagStart: "start", jsatl.FlagEnd: "end",
}

// alarmParams names the fields of an alarm addition, so a raw-data view reads like the
// standard's table instead of a hex string. False when the bytes are not an alarm.
func alarmParams(ext uint8, data []byte, out map[string]any) bool {
	p, ok := alarmPrefix[ext]
	if !ok {
		return false
	}
	var a jsatl.Alarm
	if !a.Decode(ext, data) {
		return false
	}
	name, named := alarmTypeNames[ext][a.Type]
	if !named {
		name = fmt.Sprintf("code 0x%02x", a.Type)
	}
	out[p+".alarm.type"] = name
	out[p+".alarm.id"] = a.ID
	out[p+".alarm.state"] = alarmFlags[a.Flag]
	if a.Level != 0 {
		out[p+".alarm.level"] = map[uint8]string{jsatl.LevelSevere: "severe", jsatl.LevelMinor: "minor"}[a.Level]
	}
	if a.Fatigue != 0 {
		out[p+".alarm.fatigue.level"] = a.Fatigue
	}
	if a.FrontSpeed != 0 {
		out[p+".alarm.front_speed"] = a.FrontSpeed
	}
	if a.Headway != 0 {
		out[p+".alarm.headway.duration"] = float64(a.Headway) / tenths
	}
	if ext == jsatl.ExtHarsh {
		out[p+".alarm.duration"] = a.Seconds
		out[p+".alarm.threshold"] = a.Threshold
	}
	out[p+".alarm.speed"] = a.Speed
	out[p+".alarm.altitude"] = a.Altitude
	out[p+".alarm.number"] = a.Sign.No()
	out[p+".alarm.file.count"] = a.Sign.Count
	return true
}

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

// statusParams reads the flags of the status word (table 24) that a person asks about.
func statusParams(status uint32, out map[string]any) {
	bit := func(n uint) bool { return status&(1<<n) != 0 }
	out["engine.ignition.status"] = bit(0)
	out["position.valid"] = bit(1)
	out["door.lock.status"] = bit(12)
	var gnss []string
	for n, name := range map[uint]string{18: "GPS", 19: "BeiDou", 20: "GLONASS", 21: "Galileo"} {
		if bit(n) {
			gnss = append(gnss, name)
		}
	}
	if len(gnss) > 0 {
		sort.Strings(gnss)
		out["gnss.constellation.enum"] = strings.Join(gnss, "+")
	}
}
