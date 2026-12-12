// The JT/T 808 listener: sessions, what the gateway remembers about a camera, and the way out to the platform.
// Protocol plumbing is the jt808 library's; what belongs to FleetSight is which messages matter and what they mean.
package ingest

import (
	"context"
	"log/slog"
	"net"
	"sync"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/server"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
	"github.com/assettrackhq/fleetsight/gateway/internal/pull"
	"github.com/assettrackhq/fleetsight/gateway/internal/rawlog"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

// defaultSessionIdle closes a session that has sent nothing for that long, so a session that is
// open means a camera that is there: a peer behind a NAT that dropped the mapping never fails a
// keepalive probe, and its socket would otherwise stay open for good. A live camera's heartbeats
// keep its session open. jt808 sets a read deadline from it on every read, so a negative value
// would hang up at once and zero would take the library's four minutes: both fall back to this.
const defaultSessionIdle = 10 * time.Minute

// defaultActivityReport is how often, at most, a connected camera's last traffic goes to the
// platform. The platform reads a camera with no report for longer than the idle timeout as gone.
const defaultActivityReport = time.Minute

// keepalive has the kernel probe a quiet connection and close it when nobody answers: a dead
// modem is found in about ninety seconds while a camera that is only quiet stays connected.
var keepalive = net.ListenConfig{KeepAliveConfig: net.KeepAliveConfig{
	Enable: true, Idle: 30 * time.Second, Interval: 15 * time.Second, Count: 4,
}}

type Options struct {
	Addr string
	// AttachHost and AttachPort are what the camera is told to dial for attachments.
	AttachHost string
	AttachPort int
	Decoder    *decode.Decoder
	Sink       *sink.Sink
	// Store is where a file pushed over the control socket lands — the same place the
	// attachment listener writes to, so one device has one shelf.
	Store media.Store
	// Pulls is the register of card windows this gateway ordered. A 0x1206 answers one of
	// them, and without the register there is nothing to answer about.
	Pulls *pull.Registry
	// Raw is where anything the gateway cannot read is written down, bytes and all. Nil
	// is a working value that records nothing, which is every deployment but a new model.
	Raw *rawlog.Log
	// Allow is which device numbers this gateway will talk to. Nil or empty accepts every
	// camera that dials in, which is a bench and never a deployment.
	Allow *Allowlist
	// Meter counts what each camera's connection moves. Nil counts nothing.
	Meter *meter.Meter
	// MaxConns and MaxConnsPerIP cap the sockets open at once, in total and from one remote
	// address; past either, a new connection is closed unread. PreAuthTimeout is how long a
	// socket may live before its first message from an allowed camera. Zero is no limit.
	MaxConns       int
	MaxConnsPerIP  int
	PreAuthTimeout time.Duration
	// SessionIdle closes a session with no traffic for that long; ActivityReport is the least
	// time between two reports of a camera's last traffic. Zero or less takes the defaults above.
	SessionIdle    time.Duration
	ActivityReport time.Duration
	Now            func() time.Time
}

type Server struct {
	opts  Options
	jt    *server.Server
	conns *meter.Conns
	gate  *gate

	// devices is the cameras connected now; a camera leaves it when its session closes.
	mu      sync.RWMutex
	devices map[string]*Device

	// attach carries alarm attachment requests to a bounded pool of workers.
	attach chan attachJob
}

// Device is what the gateway remembers between messages. Nothing here is authoritative —
// the platform owns device records; this is only what the socket knows.
type Device struct {
	// sess is the session this record belongs to: a session that closes removes the record
	// only while it is still its own, because the camera may already have reconnected.
	sess *server.Session
	// reported is when the platform last heard this camera's last traffic.
	reported  time.Time
	Ident     string    `json:"ident"`
	Since     time.Time `json:"since"`
	LastSeen  time.Time `json:"lastSeen"`
	Version   string    `json:"protocolVersion"`
	Positions int64     `json:"positions"`
	Events    int64     `json:"events"`
}

func New(o Options) *Server {
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Allow == nil {
		o.Allow = &Allowlist{}
	}
	if o.SessionIdle <= 0 {
		o.SessionIdle = defaultSessionIdle
	}
	if o.ActivityReport <= 0 {
		o.ActivityReport = defaultActivityReport
	}
	s := &Server{
		opts: o, devices: map[string]*Device{}, conns: o.Meter.Conns(),
		gate: newGate(o.PreAuthTimeout, o.MaxConns, o.MaxConnsPerIP, o.Now),
	}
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
		// A file upload is answered with 0x8800 by hand, and a message answered twice
		// is a camera that resends until one of the two answers wins.
		Reply: func(id jt808.MsgID) bool { return id != jt808.MsgMultimedia },
	})
	s.startAttachmentWorkers()
	return s
}

// Run serves until Close. It returns the listener's error, which is nil on shutdown.
func (s *Server) Run() error {
	l, err := keepalive.Listen(context.Background(), "tcp", s.opts.Addr)
	if err != nil {
		return err
	}
	return s.Serve(l)
}

// Serve is Run on a listener the caller already has, which is how a test binds to a
// port the operating system picked instead of racing for a fixed one.
func (s *Server) Serve(l net.Listener) error { return s.jt.Serve(s.gate.wrap(s.conns.Wrap(l))) }

// closeWait bounds how long Close waits for the handlers still running.
const closeWait = 5 * time.Second

// Close stops the listener and every connection, and returns once no handler is still
// running, so whatever the cameras sent has reached the sink by then. A session the close
// itself ends is not reported offline: the cameras are still in their vehicles, and the
// gateway coming back is what they will tell the platform.
func (s *Server) Close() error {
	s.gate.begin()
	err := s.jt.Close()
	if !s.gate.shut(closeWait) {
		slog.Warn("sessions still running after the listener closed", slog.Duration("waited", closeWait))
	}
	return err
}

// Knocking is who dialled in and was refused, for the console to offer as cameras to add.
func (s *Server) Knocking() []Knock { return s.opts.Allow.Knocking() }

func (s *Server) Devices() []Device {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Device, 0, len(s.devices))
	for _, d := range s.devices {
		out = append(out, *d)
	}
	return out
}

// touch counts what a connected camera sent. A number that is not in the table has gone, and
// a message still in flight from its closed session must not bring it back.
func (s *Server) touch(ident string, positions, events int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d, ok := s.devices[ident]
	if !ok {
		return
	}
	d.Positions += int64(positions)
	d.Events += int64(events)
}

// active records that a connected camera sent something, heartbeats included, and says whether
// that is to be reported: at most once per ActivityReport, so a camera talking all day is one
// report a minute. The report goes out from the caller, outside s.mu.
func (s *Server) active(ident string) (time.Time, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d, ok := s.devices[ident]
	if !ok {
		return time.Time{}, false
	}
	now := s.opts.Now()
	d.LastSeen = now
	if now.Sub(d.reported) < s.opts.ActivityReport {
		return now, false
	}
	d.reported = now
	return now, true
}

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
func (s *Server) emit(ident string, res decode.Result) {
	s.opts.Sink.Position(res.Position)
	for _, e := range res.Events {
		s.opts.Sink.Event(e)
	}
	if res.Health != nil {
		s.opts.Sink.Health(*res.Health)
	}
	s.touch(ident, 1, len(res.Events))

	for _, a := range res.Attach {
		s.askForAttachments(ident, a)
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
	s.gate.hold()
	s.online(sess)
}

func (s *Server) closed(sess *server.Session, err error) {
	defer s.gate.release()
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
	s.gate.admit(sess.RemoteAddr().String())
	s.conns.Name(sess.RemoteAddr().String(), sess.Ident())
	sess.Data = &state{ident: sess.Ident()}
	now := s.opts.Now()

	s.mu.Lock()
	d, ok := s.devices[sess.Ident()]
	if !ok {
		d = &Device{Ident: sess.Ident()}
		s.devices[sess.Ident()] = d
	}
	d.Since, d.LastSeen, d.reported = now, now, now
	d.Version = sess.Version().String()
	d.sess = sess
	s.mu.Unlock()

	online := true
	s.opts.Sink.Health(contract.Health{Ident: sess.Ident(), At: now, Online: &online, LastActiveAt: &now})
	s.opts.Sink.Log(contract.LogEntry{Ident: sess.Ident(), At: now, Event: "session.opened", Detail: sess.RemoteAddr().String()})
	slog.Info("camera online",
		slog.String("ident", sess.Ident()), slog.String("addr", sess.RemoteAddr().String()))
	go s.askChannels(sess)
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

// forget removes the device record if it is still sess's and says whether Online=false
// should go out. It decides under s.mu, so a reconnect that registered between the
// registry check and here is not reported offline.
func (s *Server) forget(ident string, sess *server.Session) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.devices[ident]
	if d != nil && d.sess != sess {
		return false
	}
	delete(s.devices, ident)
	return true
}

func (s *Server) offline(sess *server.Session, err error) {
	// A session that was refused was never online, and telling the platform it went offline
	// would flip a vehicle's state on the strength of a connection nobody accepted.
	st, ok := sess.Data.(*state)
	if !ok {
		return
	}
	// The library drops a session from its registry before calling this, so a session still
	// registered under the number is a newer one: the camera reconnected before the old
	// socket was noticed, and its Online=true has already gone out.
	if cur := s.jt.Session(st.ident); cur != nil && cur != sess || !s.forget(st.ident, sess) {
		s.note(contract.LogEntry{Ident: st.ident, Event: "session.closed", Reason: "replaced"})
		return
	}
	// Close waits for this handler before the sink is stopped, so the entry still goes out.
	if s.gate.isClosing() {
		s.note(contract.LogEntry{Ident: st.ident, Event: "session.closed", Reason: "gateway_restart"})
		return
	}
	reason, detail := closeReason(err)
	s.note(contract.LogEntry{Ident: st.ident, Event: "session.closed", Reason: reason, Detail: detail})
	offline := false
	s.opts.Sink.Health(contract.Health{Ident: st.ident, At: s.opts.Now(), Online: &offline})
	slog.Info("camera offline", slog.String("ident", st.ident), slog.Any("err", err))
}
