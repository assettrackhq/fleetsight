package n9mlink

import (
	"log/slog"
	"net"
	"time"

	"github.com/assettrackhq/n9m"
	"github.com/assettrackhq/n9m/annexb"
)

// mediaReadBuf is one socket read's room; the Annex-B splitter does the framing.
const mediaReadBuf = 32 * 1024

// maxPendingPrefix bounds parameter sets saved for the next picture, so a sender that
// repeats non-picture NAL units without ever sending one cannot grow memory without end.
const maxPendingPrefix = 1 << 20

// media handles a connection whose first frame is CREATESTREAM. Only a stream name this
// gateway put in a live request is admitted; everything after the acknowledged handshake
// is raw Annex-B H.264, split into access units and fed to the same live writer as video
// from a JT/T 1078 camera.
func (s *Server) media(c net.Conn, m *n9m.Message) {
	name, err := n9m.ParseCreateStream(m)
	if err != nil {
		return
	}
	req, ok := s.claimStream(name, m.Session)
	if !ok {
		return
	}
	old, ok := s.attachMedia(req.session, c)
	if !ok {
		return
	}
	if old != nil && old != c {
		_ = old.Close()
	}

	addr := c.RemoteAddr().String()
	s.gate.Admit(addr)
	s.conns.Name(addr, req.ident)

	ack, err := n9m.AppendFrame(nil, n9m.AckCreateStream(m.Session, name))
	if err != nil {
		s.detachMedia(req.session, c)
		return
	}
	_ = c.SetWriteDeadline(time.Now().Add(writeWait))
	if _, err := c.Write(ack); err != nil {
		s.detachMedia(req.session, c)
		return
	}
	if s.opts.Live == nil {
		s.detachMedia(req.session, c)
		return
	}
	s.readMedia(req, c)
	s.detachMedia(req.session, c)
}

// claimStream consumes the pending live request a stream name belongs to. A name the
// gateway did not issue is refused, and so is one belonging to a stopped session, a
// disallowed ident, a recorder with no control link, or a different wire session.
func (s *Server) claimStream(name, sessionID string) (*liveRequest, bool) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	req := s.pendingStreams[name]
	if req == nil {
		return nil, false
	}
	delete(s.pendingStreams, name)
	sess := req.session
	if sess == nil || sess.stopped || s.liveSessions[sess.ident] != sess {
		return nil, false
	}
	if req.ident != sess.ident || req.channel != sess.channel || req.sessionID != sessionID {
		return nil, false
	}
	if sess.streamName == name {
		sess.streamName = ""
	}
	if s.links[req.ident] == nil {
		return nil, false
	}
	if !s.opts.Allow.Allows(req.ident) {
		return nil, false
	}
	return req, true
}

// attachMedia records c as the session's current media socket, reporting any older
// socket the caller must close. The pre-auth leash ends only after this succeeds.
func (s *Server) attachMedia(sess *liveSession, c net.Conn) (net.Conn, bool) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	if sess.stopped || s.liveSessions[sess.ident] != sess {
		return nil, false
	}
	old := sess.media
	sess.media = c
	return old, true
}

func (s *Server) detachMedia(sess *liveSession, c net.Conn) {
	s.liveMu.Lock()
	if sess.media == c {
		sess.media = nil
	}
	s.liveMu.Unlock()
}

func (s *Server) readMedia(req *liveRequest, c net.Conn) {
	sess := req.session
	var split annexb.Splitter
	var prefix []byte
	buf := make([]byte, mediaReadBuf)
	for {
		deadline := time.Time{}
		if s.opts.SessionIdle > 0 {
			deadline = time.Now().Add(s.opts.SessionIdle)
		}
		_ = c.SetReadDeadline(deadline)
		n, rerr := c.Read(buf)
		if n > 0 {
			if _, err := split.Write(buf[:n]); err != nil {
				return
			}
			for {
				unit, ok := split.Next()
				if !ok {
					break
				}
				typ, ok := annexb.Type(unit)
				if !ok {
					continue
				}
				if !annexb.IsPicture(typ) {
					if len(prefix)+len(unit) <= maxPendingPrefix {
						prefix = append(prefix, unit...)
					}
					continue
				}
				frame := make([]byte, 0, len(prefix)+len(unit))
				frame = append(frame, prefix...)
				frame = append(frame, unit...)
				prefix = prefix[:0]
				if !s.feedFrame(sess, c, req.ident, req.channel, frame, annexb.IsKeyframe(typ)) {
					return
				}
			}
			if rerr != nil {
				return
			}
		} else if rerr != nil {
			return
		}
	}
}

// feedFrame stamps one picture from the session's presentation clock and gives it to
// the live writer. The session clock continues across re-requests, so a recording of a
// watched stream has one timeline.
func (s *Server) feedFrame(sess *liveSession, c net.Conn, ident string, channel int, frame []byte, keyFrame bool) bool {
	sess.feedMu.Lock()
	defer sess.feedMu.Unlock()
	s.liveMu.Lock()
	if sess.stopped || sess.media != c {
		s.liveMu.Unlock()
		return false
	}
	if sess.clock.FPS <= 0 {
		if ln := s.links[sess.ident]; ln != nil {
			if fps := ln.fpsFor(sess.channel); fps > 0 {
				sess.clock.FPS = fps
			}
		}
	}
	at := uint64(sess.clock.Next() / time.Millisecond)
	s.liveMu.Unlock()
	if err := s.opts.Live.Feed(ident, channel, frame, keyFrame, at); err != nil {
		slog.Warn("n9m live feed", slog.String("ident", ident), slog.Int("channel", channel), slog.Any("err", err))
	}
	return true
}
