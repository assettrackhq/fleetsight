// Streamax's bus-dispatch dialect: on a named terminal 0x14 to 0x17 are route and service, not video faults.
// What the contract has no field for travels in the detail of the events from the same report.
package decode

import (
	"fmt"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/streamax"
)

const sourceException = "streamax/0x15"

type busProfile struct{}

func (busProfile) Name() string { return "streamax-bus" }

// Claims takes five ids, four of them ids JT/T 1078 spends on video faults, and two of
// those four the same width in both readings — so nothing but the device number tells them
// apart. Read as 1078 faults, a bus working route 300 reports four covered lenses and a
// dead card, every report, for as long as it is on that route.
func (busProfile) Claims(id uint8) bool {
	switch id {
	case streamax.AddVideoAlarm, streamax.AddException,
		streamax.AddRoute, streamax.AddService, streamax.AddSpeedLimit:
		return true
	}
	return false
}

// busFatigue is the one type the bus profile raises.
const busFatigue = "fatigue"

// Read takes what a bus-dispatch terminal adds to a position report.
func (busProfile) Read(d *Decoder, l *jt808.Location, res *Result, f Frame) {
	if raw, sent := l.Addition(streamax.AddException); sent {
		behaviour, fatigue, ok := streamax.Exception(l)
		switch {
		case ok && fatigue > 0:
			e := f.event(edgeKey(f, busFatigue), busFatigue, sourceException, baseSeverity[busFatigue])
			e.Detail = map[string]any{"behaviour": behaviour, "fatigueLevel": fatigue}
			res.Events = append(res.Events, e)
		case d.Unknown != nil:
			// A behaviour with no fatigue behind it. The dialect numbers these and no
			// open table names the numbers, so the bytes go to the journal to be read
			// off real traffic rather than guessed at here.
			d.Unknown(streamax.AddException, raw, f)
		}
	}
	if raw, sent := l.Addition(streamax.AddVideoAlarm); sent && d.Unknown != nil {
		// A word of video alarm flags the dialect does not publish bit by bit. It waits
		// in the journal for its table instead of being named wrongly now.
		d.Unknown(streamax.AddVideoAlarm, raw, f)
	}

	work := busWorking(l)
	if len(work) == 0 {
		return
	}
	for i := range res.Events {
		if res.Events[i].Detail == nil {
			res.Events[i].Detail = make(map[string]any, len(work))
		}
		for k, v := range work {
			res.Events[i].Detail[k] = v
		}
	}
}

// busWorking is what the bus says about its working day: the route it is on, what it is
// doing on it, and the limit in force where it is. The platform's contract has no field
// for any of the three, so they ride in the detail of the report's own events — which is
// where a reviewer needs them, and costs the platform no change.
func busWorking(l *jt808.Location) map[string]any {
	work := make(map[string]any, 3)
	if route, ok := streamax.Route(l); ok {
		work["route"] = route
	}
	if service, ok := streamax.Service(l); ok {
		work["service"] = serviceName(service)
	}
	if limit, ok := streamax.SpeedLimit(l); ok {
		// The dialect counts in tenths, as the standard does with speed.
		work["speedLimitKmh"] = float64(limit) / tenths
	}
	return work
}

// serviceNames is the dialect's 业务类型 in the words of someone reading an event: five
// states of service, and everything else a bus does on a working day.
var serviceNames = map[uint8]string{
	streamax.TrafficOutbound: "outbound",
	streamax.TrafficInbound:  "inbound",
	streamax.TrafficLoop:     "loop",
	streamax.TrafficHoldMain: "holding_main_terminus",
	streamax.TrafficHoldSub:  "holding_sub_terminus",
	streamax.TrafficLeaving:  "leaving_depot",
	streamax.TrafficEntering: "entering_depot",
	streamax.TrafficFuel:     "refuelling",
	streamax.TrafficGas:      "refilling_gas",
	streamax.TrafficCharge:   "charging",
	streamax.TrafficMinor:    "minor_repair",
	streamax.TrafficMajor:    "major_repair",
	streamax.TrafficCheck1:   "service_1",
	streamax.TrafficCheck2:   "service_2",
	streamax.TrafficCheck3:   "service_3",
	streamax.TrafficDeadhead: "deadheading",
	streamax.TrafficParked:   "parked",
}

// serviceName keeps a value the dialect does not name as its number: it is still what the
// bus said, and a reviewer can tell it from a state this build simply has no word for.
func serviceName(v uint8) string {
	if s, ok := serviceNames[v]; ok {
		return s
	}
	return fmt.Sprintf("%#02x", v)
}
