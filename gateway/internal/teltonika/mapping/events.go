package mapping

import (
	"fmt"
	"strconv"
	"time"

	"github.com/assettrackhq/teltonika"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
)

// harsh is what IO 253 says happened: 1 acceleration, 2 braking, 3 cornering.
var harsh = map[uint64]string{1: "harsh_accel", 2: "harsh_brake", 3: "harsh_corner"}

func events(ident string, r *teltonika.Record, at, received time.Time, fix bool) []contract.Event {
	var out []contract.Event
	if r.Priority == 2 {
		out = append(out, newEvent(ident, r, at, received, fix, "sos", "teltonika/priority", nil))
	}
	if r.EventID == 0 {
		return out
	}
	v, _, ok := r.IO(r.EventID)
	if !ok {
		return out
	}
	source := fmt.Sprintf("teltonika/io%d", r.EventID)
	switch r.EventID {
	case 247:
		if v != 0 {
			out = append(out, newEvent(ident, r, at, received, fix, "collision", source, map[string]any{"value": float64(v)}))
		}
	case 255:
		out = append(out, newEvent(ident, r, at, received, fix, "overspeed", source, map[string]any{"speed": float64(v)}))
	case 252:
		if v == 1 {
			out = append(out, newEvent(ident, r, at, received, fix, "power_cut", source, nil))
		}
	case 246:
		if v == 1 {
			out = append(out, newEvent(ident, r, at, received, fix, "tow", source, nil))
		}
	case 239:
		typ := "ignition_off"
		if v == 1 {
			typ = "ignition_on"
		}
		out = append(out, newEvent(ident, r, at, received, fix, typ, source, nil))
	case 253:
		typ := harsh[v]
		if typ == "" {
			break
		}
		var detail map[string]any
		if angle, _, ok := r.IO(254); ok {
			detail = map[string]any{"value": float64(angle)}
		}
		out = append(out, newEvent(ident, r, at, received, fix, typ, source, detail))
	case 249:
		if v == 1 {
			out = append(out, newEvent(ident, r, at, received, fix, "device_fault", source, map[string]any{"reason": "jamming"}))
		}
	}
	return out
}

func newEvent(ident string, r *teltonika.Record, at, received time.Time, fix bool, typ, source string, detail map[string]any) contract.Event {
	speed := float64(r.GPS.Speed)
	e := contract.Event{
		Key:        ident + ":" + typ + ":" + strconv.FormatUint(r.Timestamp, 10),
		Ident:      ident,
		Type:       typ,
		Severity:   decode.Severity(typ),
		OccurredAt: at,
		ReceivedAt: received,
		SpeedKmh:   &speed,
		Source:     source,
		Detail:     detail,
	}
	if fix {
		lat, lon := r.Degrees()
		e.Lat = &lat
		e.Lon = &lon
	}
	return e
}
