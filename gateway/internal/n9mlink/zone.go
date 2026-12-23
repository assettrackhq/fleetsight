// Waiting for a connection's OFS answer before resolving time-bearing and next-position frames.
package n9mlink

import (
	"time"

	"github.com/assettrackhq/n9m"
)

// zoneWait is how long a new connection holds frames for the configuration answer.
var zoneWait = 5 * time.Second

// Bounds on frames held while waiting for the recorder's zone; the first frame past a bound
// releases the held ones instead of losing anything.
const (
	maxHeldFrames = 1024
	maxHeldBytes  = 4 << 20
)

type heldFrame struct {
	typ     n9m.FrameType
	payload []byte
}

func (s *Server) startZoneHold(ln *link) {
	if s.opts.Decoder == nil || s.opts.Decoder.Clocks == nil {
		return
	}
	ln.procMu.Lock()
	ln.hold.Start(zoneWait, func() { s.releaseZone(ln) }, maxHeldFrames, maxHeldBytes)
	ln.procMu.Unlock()
}

func n9mHeld(m *n9m.Message) bool {
	switch m.Kind() {
	case n9m.KindAlarm, n9m.KindIOStatus, n9m.KindTelemetry, n9m.KindDevInfoChange:
		return true
	}
	return false
}

// holdFrame queues one frame while the connection waits for its OFS answer. When a bound is
// reached it releases what waited and returns false so the current frame is read in order,
// losing nothing.
func (s *Server) holdFrame(ln *link, typ n9m.FrameType, payload []byte) bool {
	if !ln.hold.Active() {
		return false
	}
	f := heldFrame{typ: typ, payload: append([]byte(nil), payload...)}
	if ln.hold.Add(f, len(payload)) {
		return true
	}
	s.releaseHeldLocked(ln)
	return false
}

func (s *Server) releaseZone(ln *link) {
	ln.procMu.Lock()
	defer ln.procMu.Unlock()
	s.releaseHeldLocked(ln)
}

func (s *Server) releaseHeldLocked(ln *link) {
	for _, f := range ln.hold.Release() {
		_ = s.messageLocked(ln, f.typ, f.payload, false)
	}
}
