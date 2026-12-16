// Turns a JT/T 808 location report into the platform's contract — track, events, camera health.
// The whole mapping between the wire and the product lives here, and it is pure, so it is tested without a socket.
package decode

import (
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/jsatl"

	"github.com/assettrackhq/fleetsight/gateway/internal/clock"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// LocOf is the zone ident's clock runs in: pinned or declared, or Loc until one is known.
func (d *Decoder) LocOf(ident string) *time.Location { return d.Clocks.Loc(ident, d.Loc) }

type Decoder struct {
	// Loc is the zone a camera's clock is read in until Clocks knows its own. JT/T 808
	// fixes it at GMT+8, but cameras are set by whoever installed them.
	Loc *time.Location
	// Clocks holds each camera's pinned or declared zone. Nil reads every camera in Loc.
	Clocks *clock.Book
	Now    func() time.Time
	Dial   []Dialect
	// Profile answers which vendor profile a device number runs, nil for none. Nil here,
	// the default, reads every camera as plain 808, 1078 and T/JSATL12, which is what a
	// camera nobody has profiled should be read as.
	Profile func(ident string) Profile
	// Unknown is called for an addition no standard and no dialect claimed. It is how a
	// vendor's own field is found: the alternative is that it is silently dropped, which
	// is exactly what happens today on every camera nobody has profiled.
	Unknown func(id uint8, data []byte, f Frame)
}

type Result struct {
	Position contract.Position
	Events   []contract.Event
	Health   *contract.Health
	// Attach lists alarms the camera says it has files for. The gateway answers each one
	// with a 0x9208, which is the only way a clip ever leaves the device.
	Attach []Attachment
}

// Attachment carries the raw alarm sign because 0x9208 has to echo it back byte for byte —
// the camera matches its stored files by this, not by our string form of it.
type Attachment struct {
	AlarmNo string
	Count   int
	Sign    jsatl.Sign
}

// Location is the entry point. prevAlarm is the alarm word of the previous report from the
// same device, which is what makes a held alarm one event instead of a stream of them.
func (d *Decoder) Location(ident string, l *jt808.Location, prevAlarm uint32) Result {
	now := d.Now()
	if offset, ok := declaredZone(l); ok {
		// Recorded before this report's own time is read, so the first report already uses it.
		d.Clocks.Declare(ident, offset)
	}
	at := l.Time.In(d.LocOf(ident)).UTC()
	if at.IsZero() {
		at = now
	}
	lat, lon := l.Degrees()
	f := Frame{
		Ident:      ident,
		OccurredAt: at,
		ReceivedAt: now,
		Fix:        l.Fix(),
		Lat:        lat,
		Lon:        lon,
		SpeedKmh:   float64(l.Speed) / tenths,
	}

	var prof Profile
	if d.Profile != nil {
		prof = d.Profile(ident)
	}
	res := Result{Position: contract.Position{
		Ident:      ident,
		OccurredAt: at,
		ReceivedAt: now,
		Lat:        lat,
		Lon:        lon,
		SpeedKmh:   f.SpeedKmh,
		HeadingDeg: int(l.Heading),
		AltitudeM:  int(l.Altitude),
		Alarms:     alarmNames(l.Alarm),
		Kind:       "live",
		Params:     Params(l, prof),
	}}

	d.readAdditions(l, &res, f, prof)
	res.Events = d.edgeEvents(l.Alarm, prevAlarm, f, res.Events)
	if prof != nil {
		// Last of all, so what the profile reads reaches the alarm-word events too.
		prof.Read(d, l, &res, f)
	}
	return res
}

// readAdditions walks the additions in the order the device wrote them: the satellite count
// lands on the position, the standard's alarms become events, video faults become health.
func (d *Decoder) readAdditions(l *jt808.Location, res *Result, f Frame, prof Profile) {
	var health *contract.Health
	for _, add := range l.Additions {
		if prof != nil && prof.Claims(add.ID) {
			continue // the profile reads this id itself, after the loop
		}
		switch add.ID {
		case jt808.AddMileage, jt808.AddRSSI:
			// Plain telemetry: Params has named it, and it is nobody's unknown addition.
		case jt808.AddSatellites:
			if len(add.Data) == 1 {
				res.Position.Satellites = ptr(int(add.Data[0]))
			}
		case jt808.AddVideoFaults, jt808.AddSignalLost, jt808.AddObstructed, jt808.AddStorageBad:
			// A camera that said nothing about its lens must not have its stored value
			// flipped to a guess, so health only exists once one of these shows up.
			if health == nil {
				health = &contract.Health{Ident: f.Ident, At: f.ReceivedAt, Online: ptr(true)}
			}
			res.Events = videoFault(add.ID, add.Data, health, f, res.Events)
		default:
			d.alarmAddition(add.ID, add.Data, f, res)
		}
	}
	res.Health = health
}

// alarmAddition handles the active-safety standard first and the vendor dialects after.
func (d *Decoder) alarmAddition(id uint8, data []byte, f Frame, res *Result) {
	var alarm jsatl.Alarm
	if alarm.Decode(id, data) {
		if e, ok := standardEvent(&alarm, f); ok {
			res.Events = append(res.Events, e)
			if alarm.Sign.Count > 0 {
				res.Attach = append(res.Attach, Attachment{
					AlarmNo: e.AlarmNo, Count: int(alarm.Sign.Count), Sign: alarm.Sign,
				})
			}
		}
		return
	}
	for _, dl := range d.Dial {
		if e, ok := dl.Event(id, data, f); ok {
			res.Events = append(res.Events, e)
			return
		}
	}
	if d.Unknown != nil {
		d.Unknown(id, data, f)
	}
}

// mileageKm reads the mileage addition: tenths of a kilometre in four bytes.
func mileageKm(d []byte) float64 { return float64(be32(d)) / tenths }

func be32(b []byte) uint32 {
	return uint32(b[0])<<24 | uint32(b[1])<<16 | uint32(b[2])<<8 | uint32(b[3])
}

func ptr[T any](v T) *T { return &v }
