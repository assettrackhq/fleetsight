// Jimi IoT's 0xE8: three telemetry sub-types, or an alarm code standing where a sub-type would be.
// The whole addition travels as jt808.0xe8 hex, and a telemetry sub-type's fields beside it as sent;
// a code with no product meaning goes to the journal with its bytes.
package decode

import (
	"encoding/hex"
	"fmt"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/jimi"
)

const sourceJimi = "jimi/0xe8"

type jimiProfile struct{}

func (jimiProfile) Name() string { return "jimi" }

// Claims takes the dialect's one addition. 0xE8 is outside every id JT/T 808, JT/T 1078 and
// T/JSATL12 assign, so naming a camera that is not a JC loses it nothing — unlike the bus
// profile, where the ids collide.
func (jimiProfile) Claims(id uint8) bool { return id == jimi.AddExtended }

func (jimiProfile) Read(d *Decoder, l *jt808.Location, res *Result, f Frame) {
	raw, sent := l.Addition(jimi.AddExtended)
	if !sent {
		return
	}
	sub, ok := jimi.Sub(l)
	if !ok {
		d.note(jimi.AddExtended, raw, f)
		return
	}
	switch sub {
	case jimi.SubPower, jimi.SubStatus:
		// Only a sub-type that does not parse is journalled; one that does has its fields read out.
		if !jimiParses(sub, l) {
			d.note(jimi.AddExtended, raw, f)
			return
		}
		jimiFields(sub, raw[3:3+int(raw[2])], res.Position.Params)
	case jimi.SubUpload:
		// How the report reached the platform, and whether the terminal had been holding
		// it. Neither is a field the contract has, and neither is unread bytes, so there
		// is nothing to raise and nothing to journal.
	default:
		// Not a sub-type at all: the two bytes are the alarm code themselves.
		kind, named := jimiAlarms[sub]
		if !named {
			// An alarm nobody has a product meaning for. Naming it a guess would put a
			// wrong word in a review queue, so it waits in the journal with its bytes.
			d.note(jimi.AddExtended, raw, f)
			return
		}
		res.Events = append(res.Events,
			f.event(edgeKey(f, kind), kind, sourceJimi, baseSeverity[kind]))
	}
}

func jimiParses(sub uint16, l *jt808.Location) bool {
	if sub == jimi.SubPower {
		_, ok := jimi.Power(l)
		return ok
	}
	_, ok := jimi.Status(l)
	return ok
}

// jimiFields puts a sub-type's fields beside the hex, unscaled: 0x2003's by position
// (jt808.0xe8_0x2003_<n>, from 1), 0x2005's by item id (jt808.0xe8_0x2005_0x<item>), an item
// longer than four bytes as hex.
func jimiFields(sub uint16, p []byte, out map[string]any) {
	prefix := fmt.Sprintf("jt808.0xe8_0x%04x", sub)
	if sub == jimi.SubPower {
		for n, field := range [][]byte{p[0:1], p[1:2], p[2:4], p[4:5], p[5:7]} {
			out[fmt.Sprintf("%s_%d", prefix, n+1)] = beUint(field)
		}
		return
	}
	for len(p) >= 3 {
		id, n := be16(p), int(p[2])
		if len(p) < 3+n {
			return
		}
		key := fmt.Sprintf("%s_0x%04x", prefix, id)
		if v := p[3 : 3+n]; n <= 4 {
			out[key] = beUint(v)
		} else {
			out[key] = hex.EncodeToString(v)
		}
		p = p[3+n:]
	}
}

// note hands bytes to the journal when there is one, which is the only place an addition
// this build could not explain is admitted to.
func (d *Decoder) note(id uint8, data []byte, f Frame) {
	if d.Unknown != nil {
		d.Unknown(id, data, f)
	}
}

// jimiAlarms is what the dialect's codes mean to the product. Several behaviours carry two
// codes each and what separates them is unconfirmed, so both are read as the behaviour: one
// event with the right word beats two with a made-up distinction between them.
var jimiAlarms = map[uint16]string{
	jimi.AlarmSOS:             "sos",
	jimi.AlarmAcceleration:    "harsh_accel",
	jimi.AlarmAccelerationAlt: "harsh_accel",
	jimi.AlarmBraking:         "harsh_brake",
	jimi.AlarmBrakingAlt:      "harsh_brake",
	jimi.AlarmCornering:       "harsh_corner",
	jimi.AlarmCorneringAlt:    "harsh_corner",
	jimi.AlarmAccident:        "collision",
	jimi.AlarmAccidentAlt:     "collision",
	jimi.AlarmAccidentAlt2:    "collision",
	jimi.AlarmLaneChange:      "lane_departure",
	jimi.AlarmOverspeed:       "overspeed",
	jimi.AlarmTow:             "tow",
	jimi.AlarmFenceEnter:      "geofence_enter",
	jimi.AlarmFenceExit:       "geofence_exit",
	jimi.AlarmDoor:            "door",
	jimi.AlarmPowerCut:        "power_cut",
	jimi.AlarmLowBattery:      "low_battery",
	jimi.AlarmLowPower:        "low_power",
	jimi.AlarmFault:           "device_fault",
	jimi.AlarmVibration:       "vibration",
	jimi.IgnitionOn:           "ignition_on",
	jimi.IgnitionOff:          "ignition_off",
}
