package n9mlink

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"strconv"
	"sync"
	"time"

	"github.com/assettrackhq/n9m"
	"github.com/assettrackhq/n9m/annexb"
)

// liveRefreshEvery is how often a watched stream is asked for again. An N9M media
// session has one key frame, at its start, and an HLS segmenter cuts the next segment
// only on a key frame; a connection left open never produces the next segment.
const liveRefreshEvery = 5 * time.Second

// liveSlotFreeWait is how long the recorder is given to free its single media task
// slot after a media socket closes. A request sooner can answer ERRORCODE 26 TASK FULL.
const liveSlotFreeWait = time.Second

// defaultCommandWait is how long a live request waits for the device's answer when
// Options did not say.
const defaultCommandWait = 5 * time.Second

var (
	// ErrNotConnected means the recorder has no control link to send a live order on.
	ErrNotConnected = errors.New("n9m: recorder not connected")
	// ErrRefused is matched by a RefusalError: the recorder heard the order and said no.
	ErrRefused = errors.New("n9m: recorder refused")
)

// RefusalError is a non-zero ERRORCODE in the RESPONSE to a media command.
type RefusalError struct {
	Operation  string
	ErrorCode  int
	ErrorCause string
}

func (e *RefusalError) Error() string {
	if e.ErrorCause != "" {
		return fmt.Sprintf("recorder refused %s: %s (code %d)", e.Operation, e.ErrorCause, e.ErrorCode)
	}
	return fmt.Sprintf("recorder refused %s: error code %d", e.Operation, e.ErrorCode)
}

func (e *RefusalError) Unwrap() error { return ErrRefused }

// liveRequest is one REQUESTALIVEVIDEO whose STREAMNAME the recorder will present on
// the media connection it opens. It is removed from pending before it is answered.
type liveRequest struct {
	ident   string
	channel int
	session *liveSession
}

type liveSession struct {
	key     string
	ident   string
	channel int
	audio   bool

	ctx    context.Context
	cancel context.CancelFunc

	// The fields below are guarded by Server.liveMu.
	stopped     bool
	loopStarted bool
	streamName  string
	media       net.Conn
	clock       annexb.Clock

	// feedMu orders feeding the last frame before stopping the writer on this channel.
	feedMu      sync.Mutex
	loopDone    chan struct{}
	stoppedDone chan struct{}
}

func liveKey(ident string, channel int) string {
	return ident + "/" + strconv.Itoa(channel)
}

// Live starts or stops live video for an N9M recorder. Starting sends REQUESTALIVEVIDEO
// and waits for the answer; if a stream is already open on the recorder it is closed
// and the task slot left a second to free first, because the recorder has only one.
// Stopping closes the media socket: the protocol has no live stop command.
func (s *Server) Live(ctx context.Context, ident string, channel int, audio, stop bool) error {
	if stop {
		s.stopLive(ident, channel)
		return nil
	}
	if s.opts.Live == nil {
		return errors.New("n9m: no media server in this process")
	}

	key := liveKey(ident, channel)
	s.liveMu.Lock()
	old := s.liveSessions[key]
	s.liveMu.Unlock()
	if old != nil {
		s.stopSession(old)
	}

	sessCtx, cancel := context.WithCancel(context.Background())
	sess := &liveSession{
		key: key, ident: ident, channel: channel, audio: audio,
		ctx: sessCtx, cancel: cancel, loopDone: make(chan struct{}), stoppedDone: make(chan struct{}),
	}
	s.liveMu.Lock()
	s.liveSessions[key] = sess
	s.liveMu.Unlock()

	if err := s.requestLive(ctx, sess); err != nil {
		s.stopSession(sess)
		return err
	}
	s.liveMu.Lock()
	if sess.stopped {
		s.liveMu.Unlock()
		return context.Canceled
	}
	sess.loopStarted = true
	s.liveMu.Unlock()
	go s.runLive(sess)
	return nil
}

// runLive re-requests the stream while the viewer keeps it. Each request closes the
// previous media socket and gives the slot a second to free, so a request after the
// first is a new media session with the key frame the segmenter needs.
func (s *Server) runLive(sess *liveSession) {
	defer close(sess.loopDone)
	ticker := time.NewTicker(s.liveEvery)
	defer ticker.Stop()
	for {
		select {
		case <-sess.ctx.Done():
			return
		case <-ticker.C:
		}
		ctx, cancel := context.WithTimeout(sess.ctx, s.commandWait)
		err := s.requestLive(ctx, sess)
		cancel()
		if err == nil || sess.ctx.Err() != nil {
			continue
		}
		slog.Warn("n9m live re-request failed",
			slog.String("ident", sess.ident), slog.Int("channel", sess.channel), slog.Any("err", err))
		if errors.Is(err, ErrNotConnected) {
			go s.stopSession(sess)
			return
		}
	}
}

// requestLive sends one REQUESTALIVEVIDEO with a fresh stream name. The per-recorder
// lock serialises orders: closing the old socket, the wait for its slot and the new
// request must not interleave with another channel's.
func (s *Server) requestLive(ctx context.Context, sess *liveSession) error {
	lock := s.identLock(sess.ident)
	lock.Lock()
	defer lock.Unlock()
	if sess.ctx.Err() != nil {
		return context.Canceled
	}

	s.liveMu.Lock()
	if sess.stopped {
		s.liveMu.Unlock()
		return context.Canceled
	}
	link := s.links[sess.ident]
	for name, req := range s.pendingStreams {
		if req.session != nil && req.session.ident == sess.ident {
			delete(s.pendingStreams, name)
			req.session.streamName = ""
		}
	}
	var closing []net.Conn
	if sess.media != nil {
		closing = append(closing, sess.media)
		sess.media = nil
	}
	// The recorder has one media task slot for the whole device, so another channel
	// on the same recorder still holds it.
	for _, other := range s.liveSessions {
		if other != sess && other.ident == sess.ident && other.media != nil {
			closing = append(closing, other.media)
			other.media = nil
		}
	}
	s.liveMu.Unlock()

	for _, c := range closing {
		_ = c.Close()
	}
	if len(closing) > 0 {
		timer := time.NewTimer(liveSlotFreeWait)
		select {
		case <-timer.C:
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-sess.ctx.Done():
			timer.Stop()
			return context.Canceled
		}
	}
	if sess.ctx.Err() != nil {
		return context.Canceled
	}
	if link == nil {
		return ErrNotConnected
	}

	name := n9m.StreamName(n9m.StreamLive, sess.ident, sess.channel, n9m.RandomSuffix())
	s.liveMu.Lock()
	if sess.stopped {
		s.liveMu.Unlock()
		return context.Canceled
	}
	s.pendingStreams[name] = &liveRequest{ident: sess.ident, channel: sess.channel, session: sess}
	sess.streamName = name
	s.liveMu.Unlock()

	payload, err := n9m.RequestLive(n9m.LiveRequest{
		Session:    link.session,
		Channel:    sess.channel,
		Audio:      sess.audio,
		IPAndPort:  link.mediaAddr(),
		StreamName: name,
	})
	if err != nil {
		s.dropPending(name, sess)
		return err
	}
	res, err := link.ask(ctx, n9m.OpRequestAliveVideo, payload)
	if err != nil {
		s.dropPending(name, sess)
		return err
	}
	if res == nil {
		s.dropPending(name, sess)
		return errors.New("n9m: live request has no answer")
	}
	if !res.OK() {
		s.dropPending(name, sess)
		return &RefusalError{Operation: n9m.OpRequestAliveVideo, ErrorCode: res.ErrorCode, ErrorCause: res.ErrorCause}
	}
	return nil
}

func (s *Server) dropPending(name string, sess *liveSession) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	if req := s.pendingStreams[name]; req != nil && req.session == sess {
		delete(s.pendingStreams, name)
	}
	if sess.streamName == name {
		sess.streamName = ""
	}
}

func (s *Server) identLock(ident string) *sync.Mutex {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	lock := s.identLocks[ident]
	if lock == nil {
		lock = &sync.Mutex{}
		s.identLocks[ident] = lock
	}
	return lock
}

// mediaAddr is where the recorder sends its media connection: the same host and port
// it reached on the control connection, as the N9M devices are configured.
func (ln *link) mediaAddr() string { return ln.conn.LocalAddr().String() }

func (ln *link) resolve(operation string, res *n9m.Result) {
	ln.waitMu.Lock()
	ch := ln.waiters[operation]
	if ch != nil {
		delete(ln.waiters, operation)
	}
	ln.waitMu.Unlock()
	if ch != nil {
		select {
		case ch <- res:
		default:
		}
	}
}

// ask sends one command and waits for the RESPONSE with the same operation. Responses
// are matched by operation because the library's answer carries no other request id.
func (ln *link) ask(ctx context.Context, operation string, payload []byte) (*n9m.Result, error) {
	ch := make(chan *n9m.Result, 1)
	ln.waitMu.Lock()
	if ln.waiters == nil {
		ln.waiters = map[string]chan *n9m.Result{}
	}
	if ln.waiters[operation] != nil {
		ln.waitMu.Unlock()
		return nil, fmt.Errorf("n9m: %s is already waiting for an answer", operation)
	}
	ln.waiters[operation] = ch
	ln.waitMu.Unlock()
	defer func() {
		ln.waitMu.Lock()
		if ln.waiters[operation] == ch {
			delete(ln.waiters, operation)
		}
		ln.waitMu.Unlock()
	}()

	if err := ln.writeJSON(payload); err != nil {
		return nil, err
	}
	select {
	case res := <-ch:
		return res, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (s *Server) addLink(ln *link) {
	s.liveMu.Lock()
	s.links[ln.ident] = ln
	s.liveMu.Unlock()
}

// linkClosed forgets a control link and ends the live sessions of a recorder that is
// gone. A link replaced by a newer connection for the same recorder is not the one
// whose close matters: the new link carries on.
func (s *Server) linkClosed(ln *link) {
	s.liveMu.Lock()
	current := s.links[ln.ident] == ln
	if current {
		delete(s.links, ln.ident)
	}
	var sessions []*liveSession
	if current {
		for _, sess := range s.liveSessions {
			if sess.ident == ln.ident {
				sessions = append(sessions, sess)
			}
		}
	}
	s.liveMu.Unlock()
	for _, sess := range sessions {
		s.stopSession(sess)
	}
}

func (s *Server) stopLive(ident string, channel int) {
	s.liveMu.Lock()
	sess := s.liveSessions[liveKey(ident, channel)]
	s.liveMu.Unlock()
	if sess != nil {
		s.stopSession(sess)
	}
}

func (s *Server) stopSession(sess *liveSession) {
	if sess == nil {
		return
	}
	s.liveMu.Lock()
	if sess.stopped {
		done := sess.stoppedDone
		s.liveMu.Unlock()
		<-done
		return
	}
	sess.stopped = true
	media := sess.media
	sess.media = nil
	if s.liveSessions[sess.key] == sess {
		delete(s.liveSessions, sess.key)
	}
	for name, req := range s.pendingStreams {
		if req.session == sess {
			delete(s.pendingStreams, name)
		}
	}
	sess.streamName = ""
	started := sess.loopStarted
	s.liveMu.Unlock()

	sess.cancel()
	if media != nil {
		_ = media.Close()
	}
	if started {
		<-sess.loopDone
	}
	sess.feedMu.Lock()
	if s.opts.Live != nil {
		s.opts.Live.EndFeed(sess.ident, sess.channel)
	}
	sess.feedMu.Unlock()
	close(sess.stoppedDone)
}

func (s *Server) stopAllLive() {
	s.liveMu.Lock()
	sessions := make([]*liveSession, 0, len(s.liveSessions))
	for _, sess := range s.liveSessions {
		sessions = append(sessions, sess)
	}
	s.liveMu.Unlock()
	for _, sess := range sessions {
		s.stopSession(sess)
	}
}
