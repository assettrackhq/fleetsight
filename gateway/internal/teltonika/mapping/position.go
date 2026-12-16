// Package mapping says what FleetSight calls each value a Teltonika record carries.
package mapping

import (
	"fmt"
	"time"

	"github.com/assettrackhq/teltonika"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// Map turns one record into the position it reports and the events it raises. kind is "live" or "batch".
func (t Table) Map(ident string, r *teltonika.Record, kind string, received time.Time) (contract.Position, []contract.Event) {
	if t.rows == nil {
		t = Default()
	}
	at := time.UnixMilli(int64(r.Timestamp)).UTC()
	lat, lon := r.Degrees()
	fix := r.Valid()
	if v, _, ok := r.IO(69); ok && v == 2 {
		fix = false // Traccar reads gnss.state 2 as no fix.
	}
	n := int(r.GPS.Satellites)
	pos := contract.Position{
		Ident:      ident,
		OccurredAt: at,
		ReceivedAt: received,
		Lat:        lat,
		Lon:        lon,
		SpeedKmh:   float64(r.GPS.Speed),
		HeadingDeg: int(r.GPS.Angle),
		AltitudeM:  int(r.GPS.Altitude),
		Satellites: &n,
		Kind:       kind,
		Params:     params(t.rows, r, fix),
	}
	return pos, events(ident, r, at, received, fix)
}

func params(rows map[uint16]ioRow, r *teltonika.Record, fix bool) map[string]any {
	out := map[string]any{"position.valid": fix}
	for _, io := range r.IOs {
		row, ok := rows[io.ID]
		if !ok {
			out[fmt.Sprintf("teltonika.%d", io.ID)] = float64(io.Value)
			continue
		}
		v, keep := convert(row.conv, io)
		if !keep {
			continue
		}
		name := row.name
		if io.ID == 254 && cornering(r) {
			name = "harsh.cornering.angle"
		}
		out[name] = v
	}
	for _, nx := range r.NXs {
		name := "ble.beacons"
		if nx.ID != 385 {
			name = fmt.Sprintf("teltonika.%d", nx.ID)
		}
		out[name] = hexValue(nx.Value)
	}
	return out
}

func cornering(r *teltonika.Record) bool {
	v, _, ok := r.IO(253)
	return ok && v == 3
}
