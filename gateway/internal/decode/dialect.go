// The seam a vendor protocol plugs into, and the position an alarm is read against.
// BSJ's own video dialect becomes one of these when the factory sends the spec.
package decode

import (
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// Dialect handles what JT/T 808 and T/JSATL12 do not define. Nothing else in the gateway
// changes when one is added: it reads a vendor addition and names the event it carries.
// Returning false hands the addition to the next dialect, and then to nobody.
type Dialect interface {
	Name() string
	Event(id uint8, data []byte, f Frame) (contract.Event, bool)
}

// Frame is the position the additions were reported with. It holds values rather than
// pointers because most reports carry no alarm at all, and a frame that allocates is a
// frame that allocates for every camera, every few seconds.
type Frame struct {
	Ident      string
	OccurredAt time.Time
	ReceivedAt time.Time
	// Fix says whether Lat and Lon mean anything. Without it an event carries no
	// coordinates rather than a pair of zeroes off the coast of Africa.
	Fix      bool
	Lat, Lon float64
	SpeedKmh float64
}

// event starts a contract event from the frame, filling in what every event shares.
func (f Frame) event(key, kind, source string, severity int) contract.Event {
	e := contract.Event{
		Key:        key,
		Ident:      f.Ident,
		Type:       kind,
		Severity:   severity,
		OccurredAt: f.OccurredAt,
		ReceivedAt: f.ReceivedAt,
		SpeedKmh:   ptr(f.SpeedKmh),
		Source:     source,
	}
	if f.Fix {
		e.Lat, e.Lon = ptr(f.Lat), ptr(f.Lon)
	}
	return e
}
