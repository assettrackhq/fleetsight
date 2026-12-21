package howenlink

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"sync"
	"time"

	"github.com/assettrackhq/howen"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
)

// writeWait bounds a write to a recorder whose modem stopped reading.
const writeWait = 10 * time.Second

// errRefused ends a link whose device number is not on the allowlist. The protocol has no
// answer that means "not this server", so the socket closing is the answer.
var errRefused = errors.New("howen: device not on the allowlist")

// link is one registered recorder's connection. Only its own handler touches it.
type link struct {
	ident   string
	session string
	conn    net.Conn
	// last is the latest position the recorder reported, which is where its alarms are
	// placed: an alarm carries none of its own that this gateway reads.
	last decode.Frame

	writeMu    sync.Mutex
	done       chan struct{}
	doneOnce   sync.Once
	reachMu    sync.Mutex
	reachAckMu sync.Mutex
	reachAck   chan struct{}
}

func (s *Server) serveConn(c net.Conn) {
	defer s.gate.Release()
	defer c.Close()
	frames := howen.NewFrameReader(c)
	var ln *link
	var err error
	for {
		// The gate holds a connection nobody has admitted to its own, shorter deadline.
		deadline := time.Time{}
		if s.opts.SessionIdle > 0 {
			deadline = time.Now().Add(s.opts.SessionIdle)
		}
		_ = c.SetReadDeadline(deadline)
		var f howen.Frame
		if f, err = frames.Next(); err != nil {
			break
		}
		if ln == nil {
			// Nothing is kept from a sender that has not said who it is: the raw log is for
			// what admitted recorders send, and the gate's deadline ends a connection that
			// never registers.
			if f.Type != howen.Register {
				continue
			}
			if ln, err = s.register(c, f.Payload); err != nil {
				break
			}
			continue
		}
		if err = s.message(ln, f); err != nil {
			break
		}
	}
	if ln != nil {
		ln.close()
		s.dropLink(ln)
		s.door.Closed(ln, ln.ident, err)
	}
}

// register answers a Register frame and subscribes the recorder to everything this gateway
// reads. Nothing but heartbeats arrives until the subscriptions are sent.
func (s *Server) register(c net.Conn, payload []byte) (*link, error) {
	var r howen.Registration
	if err := json.Unmarshal(payload, &r); err != nil || r.DeviceNumber == "" {
		s.opts.Raw.Note("unreadable", "", uint32(howen.Register), payload)
		return nil, errors.New("howen: registration without a device number")
	}
	ident, addr, now := r.DeviceNumber.String(), c.RemoteAddr().String(), s.opts.Now()
	if !s.opts.Allow.Allows(ident) {
		slog.Warn("recorder not on the allowlist", slog.String("ident", ident), slog.String("addr", addr))
		s.opts.Allow.Refused(ident, addr, now)
		return nil, errRefused
	}

	ln := &link{ident: ident, session: r.Session, conn: c, done: make(chan struct{})}
	out, err := howen.AppendJSON(nil, howen.RegisterAck, howen.Ack{Session: r.Session, Code: howen.CodeSuccess})
	if err == nil {
		out, err = howen.AppendJSON(out, howen.StatusSubscribe,
			howen.StatusSubscription{Session: r.Session, Content: howen.ContentSupported})
	}
	if err == nil {
		out, err = howen.AppendJSON(out, howen.AlarmSubscribe,
			howen.AlarmSubscription{Session: r.Session, Content: howen.ContentSupported})
	}
	if err == nil {
		err = ln.write(out)
	}
	if err != nil {
		return nil, err
	}

	s.gate.Admit(addr)
	s.conns.Name(addr, ident)
	s.addLink(ln)
	var h contract.Health
	if n := r.Device.Channels(); n > 0 {
		h.VideoChannels = &n
	}
	// A recorder that reconnects before its old socket is noticed has two, and only the newer
	// one is real.
	if old, ok := s.door.Opened(ln, ident, addr, r.Firmware.String(), h).(*link); ok {
		_ = old.conn.Close()
	}
	return ln, nil
}

// message handles one frame from a registered recorder. Only a failed write ends the link:
// a frame this gateway cannot read is written down and the next one is read.
func (s *Server) message(ln *link, f howen.Frame) error {
	s.door.Active(ln, ln.ident)
	switch f.Type {
	case howen.Heartbeat:
		out, _ := howen.AppendFrame(nil, howen.Heartbeat, nil)
		return ln.write(out)
	case howen.StatusData:
		s.status(ln, f.Payload)
	case howen.AlarmData:
		s.alarm(ln, f.Payload)
	case howen.StatusSubscribeAck, howen.AlarmSubscribeAck:
		if f.Type == howen.StatusSubscribeAck {
			ln.answered()
		}
		var a howen.Ack
		if err := json.Unmarshal(f.Payload, &a); err != nil {
			slog.Warn("recorder sent an unreadable subscription answer", slog.String("ident", ln.ident),
				slog.String("type", f.Type.String()), slog.Any("err", err))
		} else if !a.Code.OK() {
			slog.Warn("recorder refused a subscription", slog.String("ident", ln.ident),
				slog.String("type", f.Type.String()), slog.String("code", a.Code.String()))
		}
	default:
		s.opts.Raw.Note("message", ln.ident, uint32(f.Type), f.Payload)
	}
	return nil
}

func (s *Server) addLink(ln *link) {
	s.linkMu.Lock()
	s.links[ln.ident] = ln
	s.linkMu.Unlock()
}

func (s *Server) dropLink(ln *link) {
	s.linkMu.Lock()
	if s.links[ln.ident] == ln {
		delete(s.links, ln.ident)
	}
	s.linkMu.Unlock()
}

func (s *Server) linkOf(ident string) *link {
	s.linkMu.Lock()
	defer s.linkMu.Unlock()
	return s.links[ident]
}

func (ln *link) close() { ln.doneOnce.Do(func() { close(ln.done) }) }

func (ln *link) answered() {
	ln.reachAckMu.Lock()
	ch := ln.reachAck
	ln.reachAckMu.Unlock()
	if ch != nil {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func (s *Server) status(ln *link, payload []byte) {
	// A Howen recorder declares no zone, so it is read in FS_DEVICE_TZ.
	st, err := howen.ParseStatus(payload, s.opts.Decoder.LocOf(ln.ident))
	switch {
	case st.Incomplete != nil:
		// Firmware newer than the document sends a block nobody can size; every block before
		// it is decoded and kept, and the frame is written down so the block can be found.
		s.opts.Raw.Note("status_incomplete", ln.ident, uint32(howen.StatusData), payload)
	case err != nil:
		s.opts.Raw.Note("unreadable", ln.ident, uint32(howen.StatusData), payload)
		return
	}
	pos, health, f := s.opts.Decoder.HowenStatus(ln.ident, st)
	if pos != nil {
		s.opts.Sink.Position(*pos)
		s.door.Count(ln, ln.ident, 1, 0)
		ln.last = f
	}
	if health != nil {
		s.opts.Sink.Health(*health)
	}
}

func (s *Server) alarm(ln *link, payload []byte) {
	a, err := howen.ParseAlarm(payload)
	if err != nil {
		s.opts.Raw.Note("unreadable", ln.ident, uint32(howen.AlarmData), payload)
		return
	}
	last := ln.last
	last.Ident = ln.ident
	if e, ok := s.opts.Decoder.HowenAlarm(last, a); ok {
		s.opts.Sink.Event(e)
		s.door.Count(ln, ln.ident, 0, 1)
	} else if a.Triggered() {
		s.opts.Raw.Note("alarm", ln.ident, uint32(a.Event.Code)<<16|uint32(a.Event.Sub), a.JSON)
	}
}

func (ln *link) write(b []byte) error {
	ln.writeMu.Lock()
	defer ln.writeMu.Unlock()
	_ = ln.conn.SetWriteDeadline(time.Now().Add(writeWait))
	_, err := ln.conn.Write(b)
	return err
}
