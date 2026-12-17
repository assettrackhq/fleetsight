// A Howen H-protocol alarm read into a contract event, and the tables that name its codes.
// The numbers are V2.6's, as Navixy and Pilot Telematics both publish them.
package decode

import (
	"math"
	"strconv"

	"github.com/assettrackhq/howen"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// howenAlarms names the event codes that mean the same thing on every firmware. A code left
// out is one the product has no type for, or one whose meaning depends on the build: 13
// (geofence) does not say enter or exit, and 28 (voltage) does not say high or low.
var howenAlarms = map[howen.EventCode]string{
	howen.EventVideoBlind:   obstructedType,
	howen.EventEmergency:    "sos",
	howen.EventOverSpeed:    "overspeed",
	howen.EventAcceleration: "harsh_driving",
	howen.EventDoor:         "door",
	howen.EventStorage:      "device_fault",
	howen.EventFatigue:      "fatigue",
	howen.EventAbnormalACC:  "ignition_off",
	howen.EventGPSFault:     "device_fault",
	24:                      "harsh_accel",
	25:                      "harsh_brake",
	howen.EventACCOn:        "ignition_on",
	37:                      "tow",
}

// howenInputs names the sub-codes of an input trigger (code 4) that are an alarm. Closing a
// door, a turn signal and the beams are inputs too, and are not.
var howenInputs = map[uint16]string{1: "sos", 2: "door", 3: "door", 4: "door"}

// howenDriving names the sub-codes of a driver-monitoring or road-camera alarm (code 30)
// that the published tables agree on.
var howenDriving = map[uint16]string{
	2: "lane_departure", 4: "pedestrian", 17: "forward_collision", 18: "tailgating",
	33: "fatigue", 34: "phone_use", 35: "smoking",
	65: "fatigue", 66: "fatigue", 67: "lens_blocked", 68: "distraction",
	69: "no_seatbelt", 70: "no_driver",
	96: "blind_spot", 97: "blind_spot", 98: "blind_spot",
	99: "blind_spot", 100: "blind_spot", 101: "blind_spot",
}

func howenType(e howen.Event) (string, bool) {
	var kind string
	switch e.Code {
	case howen.EventInput:
		kind = howenInputs[e.Sub]
	case howen.EventDriving:
		kind = howenDriving[e.Sub]
	default:
		kind = howenAlarms[e.Code]
	}
	return kind, kind != ""
}

// HowenAlarm reads the start of an alarm, placed at f, the recorder's last position. The end
// of an alarm, and a code no table names, return false: the end repeats the start, and the
// caller writes an unnamed code down rather than guessing at it.
func (d *Decoder) HowenAlarm(f Frame, a *howen.Alarm) (contract.Event, bool) {
	if !a.Triggered() {
		return contract.Event{}, false
	}
	kind, ok := howenType(a.Event)
	if !ok {
		return contract.Event{}, false
	}
	f.ReceivedAt = d.Now()
	f.OccurredAt = f.ReceivedAt
	for _, c := range []howen.Clock{a.Start, a.Time} {
		if t, err := c.In(d.LocOf(f.Ident)); err == nil && !t.IsZero() && t.Year() >= 0 && t.Year() <= 9999 {
			f.OccurredAt = t.UTC()
			break
		}
	}

	channel := -1
	if a.Detail.Channel != nil {
		channel = int(*a.Detail.Channel)
	}
	// A recorder that sends an alarm again sends the same event, channel and start.
	key := f.Ident + ":howen:" + a.Event.String() + ":" + strconv.Itoa(channel) + ":" +
		strconv.FormatInt(f.OccurredAt.Unix(), 10)
	e := f.event(key, kind, "howen/"+a.Event.String(), severity(kind, 0))
	if channel >= 0 {
		e.Channel = ptr(channel)
	}
	e.Detail = map[string]any{"name": a.Event.Describe()}
	if v := a.Detail.Value; v != nil && finite(float64(*v)) {
		e.Detail["value"] = float64(*v)
	}
	if t := a.Detail.Threshold; t != nil && finite(float64(*t)) {
		e.Detail["threshold"] = float64(*t)
	}
	return e, true
}

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }
