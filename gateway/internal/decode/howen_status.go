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

// howenParams carries what the status frame says beside the position as howen.<block>.<field>,
// in the frame's own units: the protocol numbers no fields, so its block names stand in.
func howenParams(s *howen.Status, fix bool) map[string]any {
	out := map[string]any{"position.valid": fix}
	if l := s.Location; l != nil {
		out["howen.location.accuracy"] = l.Accuracy
	}
	if b := s.Basic; b != nil {
		out["howen.basic.acc"] = b.ACC
		out["howen.basic.brake"] = b.Brake
		out["howen.basic.turn_left"] = b.TurnLeft
		out["howen.basic.turn_right"] = b.TurnRight
		out["howen.basic.reverse"] = b.Reverse
		out["howen.basic.doors"] = uint8(b.Doors)
	}
	if st := s.Statistics; st != nil && st.HasMileage {
		out["howen.statistics.total"] = st.Total
		out["howen.statistics.today"] = st.Today
	}
	if n := s.Network; n != nil && n.Signal > 0 {
		// 0 is no reading, not a dead modem.
		out["howen.network.signal"] = n.Signal
	}
	return out
}
