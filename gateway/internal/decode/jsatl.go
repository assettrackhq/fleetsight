// T/JSATL12 alarms mapped onto product events: which ones we have a type for, and what the rest become.
// Reading the extensions is the library's job; deciding what they mean to a fleet manager is ours.
package decode

import (
	"github.com/assettrackhq/jt808/jsatl"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// The four maps below, with unnamed, are the whole translation from the standard's alarm codes
// to the contract's types. A code that is absent takes its extension's generic type from unnamed
// rather than a near-enough name, which would put a lie in a review queue.
var (
	adasTypes = map[uint8]string{
		jsatl.ADASForwardCollision: "forward_collision",
		jsatl.ADASLaneDeparture:    "lane_departure",
		jsatl.ADASTailgating:       "tailgating",
		jsatl.ADASPedestrian:       "pedestrian",
	}
	dmsTypes = map[uint8]string{
		jsatl.DMSFatigue:     "fatigue",
		jsatl.DMSPhone:       "phone_use",
		jsatl.DMSSmoking:     "smoking",
		jsatl.DMSDistraction: "distraction",
		jsatl.DMSNoDriver:    "no_driver",
		// Not in the standard: the cameras in the field raise it when the cab lens is covered.
		dmsLensBlocked: "lens_blocked",
	}
	// All three approaches are one blind-spot event to a driver.
	bsdTypes = map[uint8]string{
		jsatl.BSDRear: "blind_spot", jsatl.BSDRearLeft: "blind_spot", jsatl.BSDRearRight: "blind_spot",
	}
	harshTypes = map[uint8]string{
		jsatl.HarshAccel: "harsh_accel", jsatl.HarshBrake: "harsh_brake", jsatl.HarshCorner: "harsh_corner",
	}
)

const dmsLensBlocked uint8 = 0x13

// Source strings are constants rather than formatted per event: the platform reads them,
// and there are only four of them.
const (
	sourceADAS  = "jsatl12/0x64"
	sourceDMS   = "jsatl12/0x65"
	sourceBSD   = "jsatl12/0x67"
	sourceHarsh = "jsatl12/0x70"
)

// standardEvent maps one parsed extension onto a contract event.
func standardEvent(a *jsatl.Alarm, f Frame) (contract.Event, bool) {
	var (
		types  map[uint8]string
		source string
		detail map[string]any
	)
	switch a.Ext {
	case jsatl.ExtADAS:
		types, source = adasTypes, sourceADAS
		detail = map[string]any{"alarmLevel": a.Level}
		if a.FrontSpeed > 0 {
			detail["preVehicleSpeedKmh"] = a.FrontSpeed
		}
		// The standard calls this a distance and measures it in 100 ms: it is a headway.
		if a.Headway > 0 {
			detail["headway100ms"] = a.Headway
		}
		switch a.Deviation {
		case jsatl.DeviationLeft:
			detail["side"] = "left"
		case jsatl.DeviationRight:
			detail["side"] = "right"
		}

	case jsatl.ExtDMS:
		types, source = dmsTypes, sourceDMS
		detail = map[string]any{"alarmLevel": a.Level}
		if a.Fatigue > 0 {
			detail["fatigueLevel"] = a.Fatigue
		}

	case jsatl.ExtBSD:
		types, source = bsdTypes, sourceBSD
		detail = map[string]any{"approach": approach(a.Type)}

	case jsatl.ExtHarsh:
		types, source = harshTypes, sourceHarsh
		detail = map[string]any{"thresholdSeconds": a.Seconds, "threshold": a.Threshold}

	default:
		// Tyre pressure is read by the library and has no type in the contract.
		return contract.Event{}, false
	}

	// An alarm that lasts is reported twice; the end marker is not a second event.
	if a.Flag == jsatl.FlagEnd {
		return contract.Event{}, false
	}
	// A code with no type of its own still becomes an event: dropping it would also drop the
	// files the camera keeps for it, which are only ever sent when the alarm is answered.
	kind, known := types[a.Type]
	if !known {
		kind = unnamed[a.Ext]
		detail["code"] = int(a.Type)
	}
	no := a.Sign.No()
	e := f.event(f.Ident+":"+no, kind, source, severity(kind, a.Level))
	e.AlarmNo = no
	e.Detail = detail
	return e, true
}

// unnamed is the type of an alarm whose code has no name, by the extension it came in.
var unnamed = map[uint8]string{
	jsatl.ExtADAS: "road_alert", jsatl.ExtDMS: "cabin_alert",
	jsatl.ExtBSD: "blind_spot", jsatl.ExtHarsh: "harsh_driving",
}

func approach(code uint8) string {
	switch code {
	case jsatl.BSDRear:
		return "rear"
	case jsatl.BSDRearLeft:
		return "rear_left"
	case jsatl.BSDRearRight:
		return "rear_right"
	}
	return "unknown"
}
