// The second listener: the camera dials it after a 0x9208 and uploads the alarm's photos and clips.
// Nothing is transcoded here; the bytes land in the media store and the platform is told where.
package attach

import (
	"time"

	"github.com/assettrackhq/jt808/attach"

	"github.com/assettrackhq/fleetsight/gateway/internal/clock"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

type Options struct {
	Addr  string
	Store media.Store
	Sink  *sink.Sink
	// Loc reads the alarm clock inside the file until Clocks knows the camera's own zone,
	// the same pair as the decoder's.
	Loc    *time.Location
	Clocks *clock.Book
	Now    func() time.Time
	// Allows says whether a device number may upload; nil lets every number in. A refused
	// upload is read off the socket and dropped, never stored or announced.
	Allows func(ident string) bool
	// Meter counts each file against its camera. Nil counts nothing.
	Meter *meter.Meter
}

type Server struct {
	opts Options
	att  *attach.Server
}

func New(o Options) *Server {
	if o.Now == nil {
		o.Now = time.Now
	}
	s := &Server{opts: o}
	s.att = attach.New(attach.Config{
		Addr:    o.Addr,
		OnStart: s.started,
		OnFile:  s.stored,
		OnDone:  s.finished,
	})
	return s
}

// Run serves until Close. It returns the listener's error, which is nil on shutdown.
func (s *Server) Run() error { return s.att.ListenAndServe() }

func (s *Server) Close() error { return s.att.Close() }
