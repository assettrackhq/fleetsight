package teltonika

import (
	"log/slog"
	"net"
	"time"

	tserver "github.com/assettrackhq/teltonika/server"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
	"github.com/assettrackhq/fleetsight/gateway/internal/session"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
	"github.com/assettrackhq/fleetsight/gateway/internal/teltonika/mapping"
)

type Options struct {
	Addr  string
	Sink  *sink.Sink
	Allow *admit.Allowlist
	Meter *meter.Meter
	// MaxConns and MaxConnsPerIP cap the sockets open at once, in total and from one remote
	// address; past either, a new connection is closed unread. PreAuthTimeout is how long a
	// socket may live before its IMEI is accepted; a zero here, as in tests, sets no deadline.
	MaxConns       int
	MaxConnsPerIP  int
	PreAuthTimeout time.Duration
	SessionIdle    time.Duration
	ActivityReport time.Duration
	Now            func() time.Time
	Tables         func(imei string) mapping.Table
	// Sessions is the gateway's book of connected devices. Nil gives this listener its own.
	Sessions *session.Book
}

type Listener struct {
	opts  Options
	srv   *tserver.Server
	conns *meter.Conns
	gate  *admit.Gate
	door  *session.Door
}

func New(o Options) *Listener {
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Allow == nil {
		o.Allow = &admit.Allowlist{}
	}
	if o.Tables == nil {
		o.Tables = func(string) mapping.Table { return mapping.Default() }
	}
	if o.Sessions == nil {
		o.Sessions = session.New(o.Sink, o.ActivityReport, o.Now)
	}
	l := &Listener{
		opts: o, conns: o.Meter.Conns(),
		gate: admit.NewGate(o.PreAuthTimeout, o.MaxConns, o.MaxConnsPerIP, o.Now),
	}
	l.door = o.Sessions.Door("teltonika", l.gate.Closing)
	l.srv = tserver.New(tserver.Config{
		TCP:         o.Addr,
		ReadTimeout: o.SessionIdle,
		Accept:      l.accept,
		OnOpen:      l.open,
		OnAVL:       l.avl,
		OnClose:     l.closed,
	})
	return l
}

// Run serves until Close. It returns the listener's error, which is nil on shutdown.
func (l *Listener) Run() error {
	ln, err := admit.Listen(l.opts.Addr)
	if err != nil {
		return err
	}
	return l.Serve(ln)
}

// Serve is Run on a listener the caller already has, which is how a test binds to a
// port the operating system picked instead of racing for a fixed one.
func (l *Listener) Serve(ln net.Listener) error { return l.srv.Serve(l.gate.Wrap(l.conns.Wrap(ln))) }

// Close stops the listener and every connection, and returns once no handler is still
// running, so whatever the trackers sent has reached the sink by then. A session the close
// itself ends is not reported offline: the trackers are still in their vehicles, and the
// gateway coming back is what they will tell the platform.
func (l *Listener) Close() error {
	l.gate.Begin()
	err := l.srv.Close()
	if !l.gate.Shut(admit.ShutWait) {
		slog.Warn("sessions still running after the listener closed", slog.Duration("waited", admit.ShutWait))
	}
	return err
}
