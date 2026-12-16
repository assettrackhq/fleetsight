// How severe an event is to a person looking at a review queue — product policy, not protocol.
// The protocol's own two levels only nudge the number the product already assigned to the type.
package decode

// baseSeverity before the alarm level is applied. The scale is the contract's 1 to 5.
var baseSeverity = map[string]int{
	"collision": 5, "sos": 5,
	"forward_collision": 4, "pedestrian": 4, "fatigue": 4,
	"tailgating": 3, "lane_departure": 3, "blind_spot": 3,
	"distraction": 3, "phone_use": 3, "camera_obstructed": 3,
	"smoking": 2, "no_seatbelt": 2,
	"harsh_brake": 2, "harsh_accel": 2, "harsh_corner": 2,
	"overspeed": 3, "tow": 3, "power_cut": 4,
	"device_fault": 2, "vibration": 2, "low_battery": 2, "low_power": 2,
	"geofence_enter": 1, "geofence_exit": 1, "door": 1,
	"ignition_on": 1, "ignition_off": 1,
}

// Severity is the base severity of an event type, 3 for a type the table does not name.
func Severity(kind string) int { return severity(kind, 0) }

// severity raises the type's base by one for a first-level T/JSATL12 alarm, which is the
// severe one of the standard's two.
func severity(kind string, level byte) int {
	s, ok := baseSeverity[kind]
	if !ok {
		s = 3
	}
	if level == 0x01 {
		s++
	}
	return min(s, 5)
}
