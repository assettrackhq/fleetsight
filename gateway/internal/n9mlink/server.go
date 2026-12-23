// The Streamax N9M listener: a recorder dials in with its DSNO, is answered, and reports
// positions, telemetry and alarms. The wire is the n9m library's; which recorder is let in is ours.
package n9mlink

import (
	"log/slog"
	"net"
	"sync"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/admit"
	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/decode"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/meter"
	"github.com/assettrackhq/routly/gateway/internal/rawlog"
	"github.com/assettrackhq/routly/gateway/internal/session"
	"github.com/assettrackhq/routly/gateway/internal/sink"
)

// Options mirror the JT/T 808 listener's, and main hands both the same values: one allowlist,
// one meter and one set of connection limits per gateway.
type Options struct {
	Addr string
	// MediaAddr is the public "host:port" a recorder is told to dial for live media.
	// The media connection arrives on the same listener as control, but behind NAT
	// that listener's own address is not one the recorder can reach.
	MediaAddr string
	Decoder   *decode.Decoder
	Sink      *sink.Sink
	Raw       *rawlog.Log
	Allow     *admit.Allowlist
	Meter     *meter.Meter

	MaxConns       int
	MaxConnsPerIP  int
	PreAuthTimeout time.Duration
	// SessionIdle closes a link with no frame for that long. Zero sets no deadline.
	SessionIdle    time.Duration
	ActivityReport time.Duration
	Now            func() time.Time
	// Sessions is the gateway's book of connected devices. Nil gives this listener its own.
	Sessions *session.Book
	// Live is the media server N9M live video is fed into, so recorders use the same
	// ffmpeg/HLS writer as cameras on the JT/T 1078 port.
	Live *live.Server
	// CommandWait is how long a live order waits for the recorder's answer on the
	// control connection. Zero uses the API's default.
	CommandWait time.Duration
	// MediaDir is the directory media is stored under; raw captures go in its
	// n9m-probe subfolder.
	MediaDir string
}

type Server struct {
	opts  Options
	gate  *admit.Gate
	conns *meter.Conns
	door  *session.Door

	mu       sync.Mutex
	listener net.Listener

	// liveMu guards the control links and the live sessions their recorders asked
	// for; listener mu above only guards the socket.
	liveMu           sync.Mutex
	links            map[string]*link
	liveSessions     map[liveKey]*liveSession
	pendingStreams   map[string]*liveRequest
	playbackSessions map[playbackKey]*playbackSession
	pendingPlaybacks map[string]*playbackRequest
	pendingCaptures  map[string]*captureRequest
	identLocks       map[string]*sync.Mutex
	// liveEvery is how long a live session waits for a key picture before it
	// re-requests the stream.
	liveEvery time.Duration
	// liveIdle is how long a live session may go without a start order before it ends.
	liveIdle    time.Duration
	commandWait time.Duration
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
	if o.CommandWait <= 0 {
		o.CommandWait = defaultCommandWait
	}
	if o.Decoder != nil {
		if o.Decoder.Clocks == nil {
			books, _ := clock.Open("")
			o.Decoder.Clocks = books
		}
		o.Decoder.Clocks.SetFallback(o.Decoder.Loc)
	}
	if o.MediaDir == "" {
		o.MediaDir = "./media"
	}
	s := &Server{
		opts: o, conns: o.Meter.Conns(),
		gate:  admit.NewGate(o.PreAuthTimeout, o.MaxConns, o.MaxConnsPerIP, o.Now),
		links: map[string]*link{}, liveSessions: map[liveKey]*liveSession{},
		pendingStreams:   map[string]*liveRequest{},
		playbackSessions: map[playbackKey]*playbackSession{},
		pendingPlaybacks: map[string]*playbackRequest{},
		pendingCaptures:  map[string]*captureRequest{},
		identLocks:       map[string]*sync.Mutex{},
		liveEvery:        liveKeyWait, liveIdle: liveIdleWait, commandWait: o.CommandWait,
	}
	s.door = o.Sessions.Door("n9m", s.gate.Closing)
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
		slog.Warn("n9m links still running after the listener closed", slog.Duration("waited", admit.ShutWait))
	}
	s.stopAllLive()
	s.stopAllPlayback()
	return err
}
