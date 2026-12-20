// The JT/T 808 listener: sessions, what the gateway remembers about a camera, and the way out to the platform.
// Protocol plumbing is the jt808 library's; what belongs to FleetSight is which messages matter and what they mean.
package ingest

import (
	"context"
	"log/slog"
	"net"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/server"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
	"github.com/assettrackhq/fleetsight/gateway/internal/pull"
	"github.com/assettrackhq/fleetsight/gateway/internal/rawlog"
	"github.com/assettrackhq/fleetsight/gateway/internal/session"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

type Options struct {
	Addr string
	// AttachHost and AttachPort are what the camera is told to dial for attachments.
	AttachHost string
	AttachPort int
	Decoder    *decode.Decoder
	Sink       *sink.Sink
	// Files is where a file pushed over the control socket lands — the same shelf the
	// attachment listener writes to, so one device has one. Its Meter is nil: the socket
	// that carried the file is counted already.
	Files media.Keeper
	// Pulls is the register of card windows this gateway ordered. A 0x1206 answers one of
	// them, and without the register there is nothing to answer about.
	Pulls *pull.Registry
	// Raw is where anything the gateway cannot read is written down, bytes and all. Nil
	// is a working value that records nothing, which is every deployment but a new model.
	Raw *rawlog.Log
	// Allow is which device numbers this gateway will talk to. Nil or empty accepts every
	// camera that dials in, which is a bench and never a deployment.
	Allow *admit.Allowlist
	// Meter counts what each camera's connection moves. Nil counts nothing.
	Meter *meter.Meter
	// MaxConns and MaxConnsPerIP cap the sockets open at once, in total and from one remote
	// address; past either, a new connection is closed unread. PreAuthTimeout is how long a
	// socket may live before its first message from an allowed camera; the gateway's config
	// refuses zero, and a zero here, as in tests, sets no deadline.
	MaxConns       int
	MaxConnsPerIP  int
	PreAuthTimeout time.Duration
	// SessionIdle closes a session with no traffic for that long, so a session that is open
	// means a camera that is there: a peer behind a NAT that dropped the mapping never fails a
	// keepalive probe. jt808 sets a read deadline from it on every read: a negative value hangs
	// up at once and zero takes the library's four minutes, so the caller sets a positive one.
	// ActivityReport is the least time between two reports of a camera's last traffic; the
	// platform reads a camera with no report for longer than SessionIdle as gone.
	SessionIdle    time.Duration
	ActivityReport time.Duration
	Now            func() time.Time
	// Sessions is the gateway's book of connected devices, shared with the other listeners.
	// Nil gives this listener a book of its own.
	Sessions *session.Book
}

type Server struct {
	opts  Options
	jt    *server.Server
	conns *meter.Conns
	gate  *admit.Gate
	door  *session.Door

	// attach carries alarm attachment requests to a bounded pool of workers.
	attach chan attachJob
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
		opts: o, conns: o.Meter.Conns(),
		gate: admit.NewGate(o.PreAuthTimeout, o.MaxConns, o.MaxConnsPerIP, o.Now),
	}
	s.door = o.Sessions.Door("jt808", s.gate.Closing)
	if o.Allow.Open() {
		slog.Warn("no allowlist: every camera that finds this port is accepted",
			slog.String("set", "FS_ALLOW_IDENTS or FS_ALLOW_FILE"))
	}
	s.jt = server.New(server.Config{
		Addr:        o.Addr,
		IdleTimeout: o.SessionIdle,
		OnOpen:      s.open,
		OnClose:     s.closed,
		OnMessage:   s.message,
		Register:    s.register,
		// A file is answered once it is stored (0x8800), and a time query with the time itself (0x8004):
		// a general reply to either would tell the camera nothing it asked.
		Reply: func(id jt808.MsgID) bool { return id != jt808.MsgMultimedia && id != msgQueryTime },
	})
	s.startAttachmentWorkers()
	return s
}

// Run serves until Close. It returns the listener's error, which is nil on shutdown.
func (s *Server) Run() error {
	l, err := admit.Listen(s.opts.Addr)
	if err != nil {
		return err
	}
	return s.Serve(l)
}

// Serve is Run on a listener the caller already has, which is how a test binds to a
// port the operating system picked instead of racing for a fixed one.
func (s *Server) Serve(l net.Listener) error { return s.jt.Serve(s.gate.Wrap(s.conns.Wrap(l))) }

// Close stops the listener and every connection, and returns once no handler is still
// running, so whatever the cameras sent has reached the sink by then. A session the close
// itself ends is not reported offline: the cameras are still in their vehicles, and the
// gateway coming back is what they will tell the platform.
func (s *Server) Close() error {
	s.gate.Begin()
	err := s.jt.Close()
	if !s.gate.Shut(admit.ShutWait) {
		slog.Warn("sessions still running after the listener closed", slog.Duration("waited", admit.ShutWait))
	}
	return err
}

// Knocking is who dialled in and was refused, for the console to offer as cameras to add.
func (s *Server) Knocking() []admit.Knock { return s.opts.Allow.Knocking() }

// Sessions is the book this listener writes its cameras into.
func (s *Server) Sessions() *session.Book { return s.opts.Sessions }

// Version is the edition the camera registered as. A command whose body differs
// between 2013 and 2019 has to be built for the device in front of it, not for the
// one the gateway was written against.
func (s *Server) Version(ident string) jt808.Version {
	sess := s.jt.Session(ident)
	if sess == nil {
		return jt808.V2019
	}
	return sess.Version()
}

// emit is the one path out of the protocol layer: publish, count, then ask for the clips
// the alarm says are waiting on the camera.
func (s *Server) emit(sess *server.Session, res decode.Result) {
	s.opts.Sink.Position(res.Position)
	for _, e := range res.Events {
		s.opts.Sink.Event(e)
	}
	if res.Health != nil {
		s.opts.Sink.Health(*res.Health)
	}
	s.door.Count(sess, sess.Ident(), 1, len(res.Events))

	for _, a := range res.Attach {
		s.askForAttachments(sess.Ident(), a)
	}
}

/*
register answers 0x0100. A number this gateway was not told about is answered with "no
such terminal" rather than an authentication code — the camera then knows it is talking to
the wrong platform and says so on its own screen, which is what an installer needs to see.

The refusal is repeated in online() below, and deliberately: a camera is free to skip
registration and start reporting, and the session layer does not require one. Answering
0x0100 correctly is courtesy to the device; closing the session is what actually holds.
*/
func (s *Server) register(sess *server.Session, _ *jt808.Register) (string, uint8) {
	if !s.opts.Allow.Allows(sess.Ident()) {
		slog.Warn("registration refused", slog.String("ident", sess.Ident()),
			slog.String("addr", sess.RemoteAddr().String()))
		return "", jt808.RegisterNoTerminal
	}
	// The device number is its own authentication code, which is what the library does by
	// default and what these cameras expect; the list above is what decides who gets one.
	return sess.Ident(), jt808.RegisterOK
}

func (s *Server) open(sess *server.Session) {
	s.gate.Hold()
	s.online(sess)
}

func (s *Server) closed(sess *server.Session, err error) {
	defer s.gate.Release()
	s.offline(sess, err)
}

// online and offline are camera health the platform hears about without asking.
func (s *Server) online(sess *server.Session) {
	if !s.opts.Allow.Allows(sess.Ident()) {
		// Left without state and not closed here: the registration reply is still on its way
		// out, and a camera told "no such terminal" shows that on its own screen, which is
		// what an installer standing at the van needs. The socket goes in message(), once
		// the answer has been written.
		slog.Warn("camera not on the allowlist",
			slog.String("ident", sess.Ident()), slog.String("addr", sess.RemoteAddr().String()))
		s.opts.Allow.Refused(sess.Ident(), sess.RemoteAddr().String(), s.opts.Now())
		return
	}
	s.gate.Admit(sess.RemoteAddr().String())
	s.conns.Name(sess.RemoteAddr().String(), sess.Ident())
	st := &state{ident: sess.Ident(), zoneUntil: s.opts.Now().Add(zoneWait)}
	st.mu.Lock()
	st.timer = time.AfterFunc(zoneWait, func() {
		st.mu.Lock()
		defer st.mu.Unlock()
		s.release(sess, st)
	})
	st.mu.Unlock()
	sess.Data = st
	s.door.Opened(sess, sess.Ident(), sess.RemoteAddr().String(), sess.Version().String(), contract.Health{})
	go s.askChannels(sess)
	go s.askZone(sess)
}

// askChannels asks a camera that just connected how many video inputs it has (0x9003), so
// the console offers the channels it really has instead of assuming two. A camera that does
// not answer keeps whatever the platform already believes; that is a shrug, not a fault.
func (s *Server) askChannels(sess *server.Session) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	m, err := sess.Request(ctx, jt808.MsgQueryAV, nil, jt808.MsgAVAttributes)
	if err != nil {
		slog.Info("camera did not say its channels", slog.String("ident", sess.Ident()), slog.Any("err", err))
		return
	}
	var av jt808.AVAttributes
	if err := av.Decode(m.Body); err != nil || av.MaxVideoIn == 0 {
		s.opts.Raw.Note("unreadable", sess.Ident(), uint32(m.Header.ID), m.Body)
		return
	}
	n := int(av.MaxVideoIn)
	s.opts.Sink.Health(contract.Health{Ident: sess.Ident(), At: s.opts.Now(), VideoChannels: &n})
	slog.Info("camera channels", slog.String("ident", sess.Ident()), slog.Int("video", n),
		slog.Int("videoEncoding", int(av.VideoEncoding)))
}

func (s *Server) offline(sess *server.Session, err error) {
	// A session that was refused was never online, and telling the platform it went offline
	// would flip a vehicle's state on the strength of a connection nobody accepted.
	st, ok := sess.Data.(*state)
	if !ok {
		return
	}
	st.mu.Lock()
	s.release(sess, st)
	st.mu.Unlock()
	// The library drops a session from its registry before calling this, so a session still
	// registered under the number is a newer one: the camera reconnected before the old
	// socket was noticed, and its Online=true has already gone out.
	if cur := s.jt.Session(st.ident); cur != nil && cur != sess {
		s.door.Replaced(st.ident)
		return
	}
	s.door.Closed(sess, st.ident, err)
}
