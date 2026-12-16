package howenlink

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"time"

	"github.com/assettrackhq/howen"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/hangup"
)

// writeWait bounds a write to a recorder whose modem stopped reading.
const writeWait = 10 * time.Second

// errRefused ends a link whose device number is not on the allowlist. The protocol has no
// answer that means "not this server", so the socket closing is the answer.
var errRefused = errors.New("howen: device not on the allowlist")

// link is one registered recorder's connection. Only its own handler touches it.
type link struct {
	ident string
	conn  net.Conn
	// last is the latest position the recorder reported, which is where its alarms are
	// placed: an alarm carries none of its own that this gateway reads.
	last     decode.Frame
	reported time.Time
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
		s.offline(ln, err)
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

	ln := &link{ident: ident, conn: c, reported: now}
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
	if old := s.attach(ln); old != nil {
		_ = old.conn.Close()
	}
	h := contract.Health{Ident: ident, At: now, Online: ptr(true), LastActiveAt: &now}
	if n := r.Device.Channels(); n > 0 {
		h.VideoChannels = &n
	}
	s.opts.Sink.Health(h)
	s.opts.Sink.Log(contract.LogEntry{Ident: ident, At: now, Event: "session.opened", Detail: addr})
	slog.Info("recorder online", slog.String("ident", ident), slog.String("addr", addr),
		slog.String("firmware", r.Firmware.String()), slog.Int("channels", r.Device.Channels()))
	return ln, nil
}

// message handles one frame from a registered recorder. Only a failed write ends the link:
// a frame this gateway cannot read is written down and the next one is read.
func (s *Server) message(ln *link, f howen.Frame) error {
	if at, report := s.active(ln); report {
		s.opts.Sink.Health(contract.Health{Ident: ln.ident, At: at, LastActiveAt: &at})
	}
	switch f.Type {
	case howen.Heartbeat:
		out, _ := howen.AppendFrame(nil, howen.Heartbeat, nil)
		return ln.write(out)
	case howen.StatusData:
		s.status(ln, f.Payload)
	case howen.AlarmData:
		s.alarm(ln, f.Payload)
	case howen.StatusSubscribeAck, howen.AlarmSubscribeAck:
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

func (s *Server) status(ln *link, payload []byte) {
	// shortcut: a Howen recorder's offset is not learned (only JT/T 808 live reports feed the
	// book), so it is read in FS_DEVICE_TZ; learn it here too once Howen units are in the field.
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
	} else if a.Triggered() {
		s.opts.Raw.Note("alarm", ln.ident, uint32(a.Event.Code)<<16|uint32(a.Event.Sub), a.JSON)
	}
}

func (s *Server) offline(ln *link, err error) {
	if !s.detach(ln) {
		s.note(contract.LogEntry{Ident: ln.ident, Event: "session.closed", Reason: "replaced"})
		return
	}
	if s.gate.Closing() {
		s.note(contract.LogEntry{Ident: ln.ident, Event: "session.closed", Reason: "gateway_restart"})
		return
	}
	reason, detail := hangup.Reason(err)
	s.note(contract.LogEntry{Ident: ln.ident, Event: "session.closed", Reason: reason, Detail: detail})
	s.opts.Sink.Health(contract.Health{Ident: ln.ident, At: s.opts.Now(), Online: ptr(false)})
	slog.Info("recorder offline", slog.String("ident", ln.ident), slog.Any("err", err))
}

func (ln *link) write(b []byte) error {
	_ = ln.conn.SetWriteDeadline(time.Now().Add(writeWait))
	_, err := ln.conn.Write(b)
	return err
}

func ptr[T any](v T) *T { return &v }
