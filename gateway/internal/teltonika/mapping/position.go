// Package mapping turns a Teltonika record into a position and events; every IO goes out as teltonika.<id>, value as sent.
package mapping

import (
	"encoding/hex"
	"fmt"
	"time"

	"github.com/assettrackhq/teltonika"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// Map turns one record into the position it reports and the events it raises. kind is "live" or "batch".
func (t Table) Map(ident string, r *teltonika.Record, kind string, received time.Time) (contract.Position, []contract.Event) {
	if t.fixed == nil {
		t = Default()
	}
	at := recordTime(r.Timestamp, received)
	lat, lon := r.Degrees()
	fix := r.Valid()
	if v, _, ok := r.IO(t.gnss); ok && !t.fixed(v) {
		fix = false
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
		Params:     params(r, fix),
	}
	return pos, events(ident, r, at, received, fix)
}

// recordTime keeps a hostile timestamp from wrapping or leaving JSON's year range.
func recordTime(ms uint64, fallback time.Time) time.Time {
	const maxMillis = uint64(253402300799999) // 9999-12-31T23:59:59.999Z
	if ms > maxMillis {
		return fallback.UTC()
	}
	return time.UnixMilli(int64(ms)).UTC()
}

func params(r *teltonika.Record, fix bool) map[string]any {
	out := map[string]any{"position.valid": fix}
	for _, io := range r.IOs {
		var v any = io.Value
		if io.Width == 8 {
			// Above 2^53 a JSON number loses digits; the spec prints 8-byte values (iButton, ICCID) in hex too.
			v = fmt.Sprintf("%016x", io.Value)
		}
		out[fmt.Sprintf("teltonika.%d", io.ID)] = v
	}
	for _, nx := range r.NXs {
		out[fmt.Sprintf("teltonika.%d", nx.ID)] = hex.EncodeToString(nx.Value)
	}
	return out
}
