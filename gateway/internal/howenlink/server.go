// The Howen H-protocol listener: a recorder dials in, registers, and is subscribed to its
// status and alarms. The wire is the howen library's; which recorder is let in is ours.
package howenlink

import (
	"log/slog"
	"net"
	"sync"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
	"github.com/assettrackhq/fleetsight/gateway/internal/rawlog"
	"github.com/assettrackhq/fleetsight/gateway/internal/session"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

// Options mirror the JT/T 808 listener's, and main hands both the same values: one allowlist,
// one meter and one set of connection limits per gateway.
type Options struct {
	Addr    string
	Decoder *decode.Decoder
	Sink    *sink.Sink
	Raw     *rawlog.Log
	Allow   *admit.Allowlist
	Meter   *meter.Meter

	MaxConns       int
	MaxConnsPerIP  int
	PreAuthTimeout time.Duration
	// SessionIdle closes a link with no frame for that long. Zero sets no deadline.
	SessionIdle    time.Duration
	ActivityReport time.Duration
	Now            func() time.Time
	// Sessions is the gateway's book of connected devices. Nil gives this listener its own.
	Sessions *session.Book
}

type Server struct {
	opts  Options
	gate  *admit.Gate
	conns *meter.Conns
	door  *session.Door

	mu       sync.Mutex
	listener net.Listener
	linkMu   sync.Mutex
	links    map[string]*link
}

func New(o Options) *Server {
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Allow == nil {
		o.Allow = &admit.Allowlist{}
	}
	if o.Sessions == nil {
		o.Sessions = session.New(o.Sink, o.ActivityReport, o.Now)
	}
	s := &Server{
		opts: o, conns: o.Meter.Conns(), links: map[string]*link{},
		gate: admit.NewGate(o.PreAuthTimeout, o.MaxConns, o.MaxConnsPerIP, o.Now),
	}
	s.door = o.Sessions.Door("howen", s.gate.Closing)
	return s
}

func (s *Server) Run() error {
	l, err := admit.Listen(s.opts.Addr)
	if err != nil {
		return err
	}
	return s.Serve(l)
}

// Serve accepts until Close, and returns nil when Close is what stopped it.
func (s *Server) Serve(l net.Listener) error {
	l = s.gate.Wrap(s.conns.Wrap(l))
	s.mu.Lock()
	s.listener = l
	s.mu.Unlock()
	for {
		c, err := l.Accept()
		if err != nil {
			if s.gate.Closing() {
				return nil
			}
			return err
		}
		// Held before the handler starts, so a Close that comes first still waits for it.
		s.gate.Hold()
		go s.serveConn(c)
	}
}

// Close stops the listener and every link, and returns once every handler has written what
// it had to the sink. A link the close ends is not reported offline: the recorder is still in
// its vehicle, and it says so again when the gateway is back.
func (s *Server) Close() error {
	s.gate.Begin()
	s.mu.Lock()
	l := s.listener
	s.mu.Unlock()
	var err error
	if l != nil {
		err = l.Close()
	}
	if !s.gate.Shut(admit.ShutWait) {
		slog.Warn("howen links still running after the listener closed", slog.Duration("waited", admit.ShutWait))
	}
	return err
}
