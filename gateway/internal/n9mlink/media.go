package n9mlink

import (
	"bufio"
	"io"
	"log/slog"
	"net"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/n9m"
)

// media handles a connection whose first frame is CREATESTREAM. Only a stream name this
// gateway put in a live request is admitted; after the acknowledged handshake the
// connection carries either N9M-framed pictures or raw Annex-B H.264, read by
// n9m.MediaReader and fed to the same live writer as video from a JT/T 1078 camera.
func (s *Server) media(c net.Conn, br *bufio.Reader, m *n9m.Message) {
	name, err := n9m.ParseCreateStream(m)
	if err != nil {
		return
	}
	req, ok := s.claimStream(name, m.Session)
	if !ok {
		if preq, ok := s.claimPlaybackStream(name, m.Session); ok {
			s.servePlaybackMedia(preq, c, br, m)
			return
		}
		if probe, ok := s.claimCapture(name, m.Session); ok {
			s.captureMedia(c, br, m, name, probe)
		}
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
	s.readMedia(req, c, br)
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
	if sess == nil || sess.stopped || s.liveSessions[sess.liveKey] != sess {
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
	if !s.opts.Allow.AllowsN9M(req.ident) {
		return nil, false
	}
	return req, true
}

// attachMedia records c as the session's current media socket, reporting any older
// socket the caller must close. The pre-auth leash ends only after this succeeds.
func (s *Server) attachMedia(sess *liveSession, c net.Conn) (net.Conn, bool) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	if sess.stopped || s.liveSessions[sess.liveKey] != sess {
		return nil, false
	}
	old := sess.media
	sess.media = c
	return old, true
}

func (s *Server) detachMedia(sess *liveSession, c net.Conn) {
	s.liveMu.Lock()
	current := sess.media == c
	if current {
		sess.media = nil
	}
	s.liveMu.Unlock()
	if current {
		signalLive(sess.mediaGone)
	}
}

func (s *Server) readMedia(req *liveRequest, c net.Conn, r io.Reader) {
	sess := req.session
	media := n9m.NewMediaReader(r)
	for {
		deadline := time.Time{}
		if s.opts.SessionIdle > 0 {
			deadline = time.Now().Add(s.opts.SessionIdle)
		}
		_ = c.SetReadDeadline(deadline)
		pic, err := media.Next()
		if err != nil {
			return
		}
		if !s.feedFrame(sess, c, req.ident, req.channel, pic.AnnexB, pic.Key) {
			return
		}
	}
}

func signalLive(ch chan struct{}) {
	select {
	case ch <- struct{}{}:
	default:
	}
}

// feedFrame stamps one picture from the session's presentation clock and gives it to
// the live writer. The session clock continues across re-requests, so a recording of a
// watched stream has one timeline. The codec is detected from the first picture while
// it is unknown, non-key pictures included: detectCodec only accepts strict parameter
// set headers, so a slice cannot be mistaken for one. A key picture arriving while the
// codec is still unknown falls back to H.264 rather than dropping the stream, and it
// always wakes the live loop and reaches Feed. Non-key pictures before the codec is
// known are not fed.
func (s *Server) feedFrame(sess *liveSession, c net.Conn, ident string, channel int, frame []byte, keyFrame bool) bool {
	sess.feedMu.Lock()
	defer sess.feedMu.Unlock()
	s.liveMu.Lock()
	if sess.stopped || sess.media != c {
		s.liveMu.Unlock()
		return false
	}
	codec := sess.codec
	fallback := false
	if codec == 0 {
		if detected := detectCodec(frame); detected != 0 {
			codec = detected
			sess.codec = codec
		}
		if !keyFrame {
			s.liveMu.Unlock()
			return true
		}
		if codec == 0 {
			codec = stream.CodecH264
			sess.codec = codec
			fallback = true
		}
	}
	if sess.clock.FPS <= 0 {
		if ln := s.links[sess.ident]; ln != nil {
			if fps := ln.fpsForStream(sess.channel, sess.sub); fps > 0 {
				sess.clock.FPS = fps
			}
		}
	}
	at := uint64(sess.clock.Next() / time.Millisecond)
	s.liveMu.Unlock()
	if fallback {
		slog.Info("n9m live codec unknown; falling back to H.264",
			slog.String("ident", ident), slog.Int("channel", channel))
	}
	if keyFrame {
		signalLive(sess.keyFrames)
	}
	if err := s.opts.Live.Feed(ident, channel, codec, frame, keyFrame, at); err != nil {
		slog.Warn("n9m live feed", slog.String("ident", ident), slog.Int("channel", channel), slog.Any("err", err))
	}
	return true
}
