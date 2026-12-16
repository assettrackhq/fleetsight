// A Howen H-protocol status frame read into the contract: where the vehicle is, what its
// inputs say, and whether its disks are recording.
package decode

import (
	"math"

	"github.com/assettrackhq/howen"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// HowenStatus reads one status frame. The position is nil when the frame carried no location
// block, and the health is nil when it said nothing about its disks. The frame it returns is
// the last position the link knows, which is what an alarm from the same recorder is placed at.
func (d *Decoder) HowenStatus(ident string, s *howen.Status) (*contract.Position, *contract.Health, Frame) {
	now := d.Now()
	f := Frame{Ident: ident, OccurredAt: s.Time.UTC(), ReceivedAt: now}
	var pos *contract.Position
	if l := s.Location; l != nil {
		if !l.Time.IsZero() {
			f.OccurredAt = l.Time.UTC()
		}
		if f.OccurredAt.IsZero() {
			f.OccurredAt = now
		}
		f.Fix = l.Fix != howen.NoFix
		f.Lat, f.Lon, f.SpeedKmh = l.Latitude, l.Longitude, l.Speed
		pos = &contract.Position{
			Ident: ident, OccurredAt: f.OccurredAt, ReceivedAt: now,
			Lat: l.Latitude, Lon: l.Longitude, SpeedKmh: l.Speed,
			HeadingDeg: l.Heading, AltitudeM: int(math.Round(l.Altitude)),
			Satellites: ptr(l.Satellites),
			Kind:       "live",
			Params:     howenParams(s, f.Fix),
		}
	}

	var health *contract.Health
	if len(s.Disks) > 0 {
		health = &contract.Health{Ident: ident, At: now, Online: ptr(true)}
		fault := false
		for _, disk := range s.Disks {
			// A full disk is one that overwrites its oldest footage, which is how a recorder
			// is meant to run; only a disk the recorder calls abnormal is a fault.
			fault = fault || disk.State == howen.DiskAbnormal
		}
		cardSays(health, fault)
	}
	return pos, health, f
}

// howenParams names what the status frame says beside the position. A name the platform
// already reads keeps its meaning across protocols, so a Howen value on a different scale
// goes out under the vendor's own prefix instead.
func howenParams(s *howen.Status, fix bool) map[string]any {
	out := map[string]any{"position.valid": fix}
	if l := s.Location; l != nil {
		out["howen.position.accuracy"] = l.Accuracy
	}
	if b := s.Basic; b != nil {
		out["engine.ignition.status"] = b.ACC
		out["howen.brake.status"] = b.Brake
		out["howen.turn.left.status"] = b.TurnLeft
		out["howen.turn.right.status"] = b.TurnRight
		out["howen.reverse.status"] = b.Reverse
		out["howen.doors.bitmask"] = uint8(b.Doors)
	}
	if st := s.Statistics; st != nil && st.HasMileage {
		out["vehicle.mileage"] = float64(st.Total) / metresPerKm
		out["howen.mileage.today"] = float64(st.Today) / metresPerKm
	}
	if n := s.Network; n != nil && n.Signal > 0 {
		// 1 to 10 here, where gsm.signal.level is the 0 to 31 of JT/T 808; 0 is no reading.
		out["howen.gsm.signal.level"] = n.Signal
	}
	return out
}
