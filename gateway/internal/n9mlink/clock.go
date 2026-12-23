package n9mlink

import (
	"time"
)

// wallUTC is a camera's local wall clock read as UTC, without a zone applied. N9M P.T and
// the binary frame's T carry no offset in their digits.
func wallUTC(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), time.UTC)
}

func (s *Server) clockNow() time.Time {
	if s.opts.Decoder != nil && s.opts.Decoder.Now != nil {
		return s.opts.Decoder.Now()
	}
	return s.opts.Now()
}

// n9mPositionTime passes one P.T wall clock to the clock book, which owns the recorder's
// state and returns its UTC time. An alarm's CURRENTTIME never comes through here.
func (s *Server) n9mPositionTime(ln *link, wall time.Time) time.Time {
	return s.opts.Decoder.Clocks.Resolve(ln.ident, wall, s.clockNow())
}
