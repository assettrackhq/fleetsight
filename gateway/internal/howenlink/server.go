// The Howen H-protocol listener: a recorder dials in, registers, and is subscribed to its
// status and alarms. The wire is the howen library's; which recorder is let in is ours.
package howenlink

import (
	"context"
	"log/slog"
	"net"
	"sync"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
	"github.com/assettrackhq/fleetsight/gateway/internal/rawlog"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

// keepalive has the kernel close a connection whose peer stopped answering, as the JT/T 808
// listener does.
var keepalive = net.ListenConfig{KeepAliveConfig: net.KeepAliveConfig{
	Enable: true, Idle: 30 * time.Second, Interval: 15 * time.Second, Count: 4,
}}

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
}

type Server struct {
	opts  Options
	gate  *admit.Gate
	conns *meter.Conns

	mu       sync.Mutex
	listener net.Listener
	links    map[string]*link
}

func New(o Options) *Server {
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Allow == nil {
		o.Allow = &admit.Allowlist{}
	}
	return &Server{
		opts: o, links: map[string]*link{}, conns: o.Meter.Conns(),
		gate: admit.NewGate(o.PreAuthTimeout, o.MaxConns, o.MaxConnsPerIP, o.Now),
	}
}

func (s *Server) Run() error {
	l, err := keepalive.Listen(context.Background(), "tcp", s.opts.Addr)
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

const closeWait = 5 * time.Second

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
	if !s.gate.Shut(closeWait) {
		slog.Warn("howen links still running after the listener closed", slog.Duration("waited", closeWait))
	}
	return err
}

// attach makes ln the recorder's link and returns the one it replaces, if any: a recorder that
// reconnects before its old socket is noticed has two, and only the newer one is real.
func (s *Server) attach(ln *link) *link {
	s.mu.Lock()
	defer s.mu.Unlock()
	old := s.links[ln.ident]
	s.links[ln.ident] = ln
	return old
}

// detach removes ln and says whether it was still the recorder's link.
func (s *Server) detach(ln *link) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.links[ln.ident] != ln {
		return false
	}
	delete(s.links, ln.ident)
	return true
}

// active records traffic on ln and says whether it is time to tell the platform, at most once
// per ActivityReport.
func (s *Server) active(ln *link) (time.Time, bool) {
	now := s.opts.Now()
	if now.Sub(ln.reported) < s.opts.ActivityReport {
		return now, false
	}
	ln.reported = now
	return now, true
}

func (s *Server) note(e contract.LogEntry) {
	e.At = s.opts.Now()
	s.opts.Sink.Log(e)
}
