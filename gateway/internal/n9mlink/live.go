package n9mlink

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"sync"
	"time"

	"github.com/assettrackhq/n9m"
	"github.com/assettrackhq/n9m/annexb"
)

// liveKeyWait is how long a watched stream may go without a key picture before it is
// asked for again. The recorder sends a key picture about every 15 pictures, so a
// stream still doing that keeps one media connection, while a stalled stream gets a
// fresh one to supply the key frame the HLS segmenter needs.
const liveKeyWait = 10 * time.Second

// liveSlotFreeWait is how long the recorder is given to free a media task
// slot after a media socket closes. A request sooner can answer ERRORCODE 26 TASK FULL.
const liveSlotFreeWait = time.Second

// liveIdleWait is how long a live session may go without a start order before it ends,
// matching the camera-side idle drop the console's 25 s keepalive is sized for.
const liveIdleWait = 45 * time.Second

// mainHold keeps a channel on the main stream while any main order arrived within it.
// It is the live idle window: longer than the console's 25 s keepalive, so a sub
// keepalive from another viewer cannot flip an HD tile back and forth between main
// and sub while its own main keepalive keeps arriving.
const mainHold = liveIdleWait

// defaultCommandWait is how long a live request waits for the device's answer when
// Options did not say.
const defaultCommandWait = 5 * time.Second

// A TASK FULL answer means the recorder has no free media task slot:
// retry with a growing wait before telling the caller the device is busy.
const liveTaskFullAttempts = 3

// liveMaxFailures is how many re-requests in a row may fail before the loop gives up
// and stops the session, logging once instead of every failed request.
const liveMaxFailures = 3

// liveLockRetry is how long the loop yields when a start or stop holds the recorder's
// lock, keeping the pending re-request instead of dropping it.
const liveLockRetry = 10 * time.Millisecond

var (
	// ErrNotConnected means the recorder has no control link to send a live order on.
	ErrNotConnected = errors.New("n9m: recorder not connected")
	// ErrRefused is matched by a RefusalError: the recorder heard the order and said no.
	ErrRefused = errors.New("n9m: recorder refused")
	// ErrBusy means the recorder kept answering TASK FULL after every retry.
	ErrBusy = errors.New("n9m: media task slot busy")

	errTaskFull = errors.New("n9m: recorder refused REQUESTALIVEVIDEO: TASK FULL")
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
// the media connection it opens. It is removed from pending when it is claimed or
// when the order is refused or abandoned.
type liveRequest struct {
	ident     string
	channel   int
	sessionID string
	session   *liveSession
}

// Media sockets are per channel. Commands still share the recorder's control link.
type liveKey struct {
	ident   string
	channel int
}

type liveSession struct {
	liveKey
	audio bool
	sub   bool

	ctx    context.Context
	cancel context.CancelFunc

	// The fields below are guarded by Server.liveMu.
	stopped       bool
	loopStarted   bool
	streamName    string
	media         net.Conn
	clock         annexb.Clock
	lastOrder     time.Time
	lastMainOrder time.Time

	// keyFrames wakes the live loop when a key picture arrives, and mediaGone when
	// the current media socket closes; both are buffered and coalesce.
	keyFrames chan struct{}
	mediaGone chan struct{}

	// codec is the codec of the session's stream, detected from its first parameter
	// set or settled as H.264 when a key picture arrives without one, and kept
	// across media re-requests; zero until known. Guarded by feedMu.
	codec uint8

	// feedMu orders feeding the last frame before stopping the writer on this channel.
	feedMu      sync.Mutex
	loopDone    chan struct{}
	stoppedDone chan struct{}
}

// Live starts or stops live video for one channel of an N9M recorder. A start for a
// channel already live on the same stream refreshes that session; a request for the
// other stream restarts it with the new STREAMTYPE, except that a sub order within
// mainHold of a main order only refreshes the main session. Channels are independent,
// so another channel's session is untouched. Stopping closes that channel's media
// socket: the protocol has no live stop command.
func (s *Server) Live(ctx context.Context, ident string, channel int, audio, sub, stop bool) error {
	if stop {
		s.stopLive(ident, channel)
		return nil
	}
	if s.opts.Live == nil {
		return errors.New("n9m: no media server in this process")
	}
	// One media task slot serves one stream: a live start replaces a card playback on
	// the same channel, its stop command sent before the live order can collide.
	_ = s.StopPlayback(context.Background(), ident, channel)

	lock := s.identLock(ident)
	lock.Lock()
	defer lock.Unlock()

	s.liveMu.Lock()
	key := liveKey{ident: ident, channel: channel}
	old := s.liveSessions[key]
	now := s.opts.Now()
	lastMainOrder := time.Time{}
	if old != nil {
		lastMainOrder = old.lastMainOrder
	}
	if old != nil && !old.stopped {
		if old.sub == sub {
			old.audio = audio
			old.lastOrder = now
			if !sub {
				old.lastMainOrder = now
			}
			s.liveMu.Unlock()
			return nil
		}
		if !old.sub && sub && now.Sub(old.lastMainOrder) < mainHold {
			old.audio = audio
			old.lastOrder = now
			s.liveMu.Unlock()
			return nil
		}
	}
	s.liveMu.Unlock()
	hadMedia := false
	if old != nil {
		// One fMP4 output cannot change resolution, so a real stream switch restarts the writer.
		hadMedia = s.stopSessionLocked(old)
	}
	if !sub {
		lastMainOrder = now
	}

	sessCtx, cancel := context.WithCancel(context.Background())
	sess := &liveSession{
		liveKey: key, audio: audio, sub: sub,
		ctx: sessCtx, cancel: cancel, lastOrder: now, lastMainOrder: lastMainOrder,
		keyFrames: make(chan struct{}, 1), mediaGone: make(chan struct{}, 1),
		loopDone: make(chan struct{}), stoppedDone: make(chan struct{}),
	}
	s.liveMu.Lock()
	if ln := s.links[ident]; ln != nil {
		sess.clock.FPS = ln.fpsForStream(channel, sub)
	}
	s.liveSessions[key] = sess
	s.liveMu.Unlock()

	if hadMedia {
		// The old media socket just closed; give the recorder the same slot-free
		// wait a re-request gets before sending the new session's first order.
		if err := liveWait(ctx, sess, liveSlotFreeWait); err != nil {
			s.stopSessionLocked(sess)
			return err
		}
	}
	if err := s.requestLive(ctx, sess); err != nil {
		s.stopSessionLocked(sess)
		return err
	}
	s.liveMu.Lock()
	if sess.stopped {
		s.liveMu.Unlock()
		s.stopSessionLocked(sess)
		return context.Canceled
	}
	sess.loopStarted = true
	s.liveMu.Unlock()
	go s.runLive(sess)
	return nil
}

// runLive re-requests the stream while the viewer keeps it, only when the media
// socket closes or no key picture has arrived for liveKeyWait. Each request closes the
// previous media socket and gives the slot a second to free, so the recorder gets a
// new media session with the key frame the segmenter needs. Three failed re-requests
// in a row end the session with one log line, and so does liveIdleWait without a
// start order, since an abandoned viewer would otherwise hold the recorder open.
func (s *Server) runLive(sess *liveSession) {
	defer close(sess.loopDone)
	keyWait := s.liveEvery
	if keyWait <= 0 {
		keyWait = liveKeyWait
	}
	idleFor := s.liveIdle
	if idleFor <= 0 {
		idleFor = liveIdleWait
	}
	timer := time.NewTimer(keyWait)
	defer timer.Stop()
	reset := func() {
		if !timer.Stop() {
			select {
			case <-timer.C:
			default:
			}
		}
		timer.Reset(keyWait)
	}
	idle := time.NewTimer(idleFor)
	defer idle.Stop()
	resetIdle := func() {
		s.liveMu.Lock()
		last := sess.lastOrder
		s.liveMu.Unlock()
		wait := last.Add(idleFor).Sub(s.opts.Now())
		if wait < 0 {
			wait = 0
		}
		if !idle.Stop() {
			select {
			case <-idle.C:
			default:
			}
		}
		idle.Reset(wait)
	}
	resetIdle()
	failures := 0
	pending := false
	for {
		if sess.ctx.Err() != nil {
			return
		}
		trigger := pending
		pending = false
		if !trigger {
			select {
			case <-sess.ctx.Done():
				return
			case <-sess.keyFrames:
				reset()
				continue
			case <-sess.mediaGone:
				trigger = true
			case <-timer.C:
				// A key that arrived just as the timer fired still resets it.
				select {
				case <-sess.keyFrames:
					reset()
					continue
				default:
				}
				trigger = true
			case <-idle.C:
				s.liveMu.Lock()
				last := sess.lastOrder
				s.liveMu.Unlock()
				if s.opts.Now().Sub(last) >= idleFor {
					go s.expireLive(sess, last, idleFor)
					return
				}
				resetIdle()
				continue
			}
		}
		lock := s.identLock(sess.ident)
		if !lock.TryLock() {
			// A stop holds the lock and waits for this loop to end.
			if sess.ctx.Err() != nil {
				return
			}
			pending = true
			select {
			case <-sess.ctx.Done():
				return
			case <-time.After(liveLockRetry):
			}
			continue
		}
		if sess.ctx.Err() != nil {
			lock.Unlock()
			return
		}
		ctx, cancel := context.WithTimeout(sess.ctx, s.commandWait)
		err := s.requestLive(ctx, sess)
		cancel()
		lock.Unlock()
		reset()
		if err == nil {
			failures = 0
			continue
		}
		if sess.ctx.Err() != nil {
			return
		}
		failures++
		if failures >= liveMaxFailures {
			slog.Warn("n9m live stopped after repeated failures",
				slog.String("ident", sess.ident), slog.Int("channel", sess.channel),
				slog.Int("failures", failures), slog.Any("err", err))
			go s.stopSession(sess)
			return
		}
	}
}

// expireLive ends a session the loop found idle once it holds the recorder's lock, so a
// keepalive that came in meanwhile still keeps it alive.
func (s *Server) expireLive(sess *liveSession, seen time.Time, idleFor time.Duration) {
	lock := s.identLock(sess.ident)
	lock.Lock()
	defer lock.Unlock()
	s.liveMu.Lock()
	expired := !sess.stopped && s.liveSessions[sess.liveKey] == sess &&
		sess.lastOrder.Equal(seen) && s.opts.Now().Sub(seen) >= idleFor
	s.liveMu.Unlock()
	if expired {
		s.stopSessionLocked(sess)
	}
}

// requestLive sends one REQUESTALIVEVIDEO with a fresh stream name, retrying TASK FULL
// with a growing slot-free wait. The per-recorder lock is held by the caller, so
// closing the old socket, waiting for its slot and the new request cannot interleave
// with another start, stop or re-request.
func (s *Server) requestLive(ctx context.Context, sess *liveSession) error {
	var last error
	for attempt := 0; attempt < liveTaskFullAttempts; attempt++ {
		if attempt > 0 {
			if err := liveWait(ctx, sess, liveSlotFreeWait*time.Duration(attempt)); err != nil {
				if sess.ctx.Err() != nil {
					return context.Canceled
				}
				if errors.Is(ctx.Err(), context.DeadlineExceeded) {
					// The caller's budget ran out while retrying a slot the recorder
					// already said was full: report the retryable busy answer.
					return fmt.Errorf("%w: %v", ErrBusy, last)
				}
				return err
			}
		}
		err := s.requestLiveOnce(ctx, sess)
		if err == nil {
			return nil
		}
		last = err
		if !errors.Is(err, errTaskFull) {
			return err
		}
	}
	return fmt.Errorf("%w: %v", ErrBusy, last)
}

func (s *Server) requestLiveOnce(ctx context.Context, sess *liveSession) error {
	reqCtx, cancel := context.WithCancel(sess.ctx)
	defer cancel()
	stopCaller := context.AfterFunc(ctx, cancel)
	defer stopCaller()
	if err := reqCtx.Err(); err != nil {
		return liveDoneError(ctx, sess, err)
	}

	s.liveMu.Lock()
	if sess.stopped || s.liveSessions[sess.liveKey] != sess {
		s.liveMu.Unlock()
		return context.Canceled
	}
	for name, req := range s.pendingStreams {
		if req.session == sess {
			delete(s.pendingStreams, name)
		}
	}
	sess.streamName = ""
	media := sess.media
	sess.media = nil
	s.liveMu.Unlock()

	if media != nil {
		_ = media.Close()
		if err := liveWait(reqCtx, sess, liveSlotFreeWait); err != nil {
			return liveDoneError(ctx, sess, err)
		}
	}
	if err := reqCtx.Err(); err != nil {
		return liveDoneError(ctx, sess, err)
	}

	// The link is read again after any wait: the recorder may have reconnected while
	// the slot was freeing, and the old socket is no longer the one to send on.
	s.liveMu.Lock()
	if sess.stopped || s.liveSessions[sess.liveKey] != sess {
		s.liveMu.Unlock()
		return context.Canceled
	}
	link := s.links[sess.ident]
	if link == nil {
		s.liveMu.Unlock()
		return ErrNotConnected
	}
	if sess.clock.FPS <= 0 {
		if fps := link.fpsForStream(sess.channel, sess.sub); fps > 0 {
			sess.clock.FPS = fps
		}
	}
	name := n9m.StreamName(n9m.StreamLive, sess.ident, sess.channel, n9m.RandomSuffix())
	s.pendingStreams[name] = &liveRequest{
		ident: sess.ident, channel: sess.channel, sessionID: link.session, session: sess,
	}
	sess.streamName = name
	s.liveMu.Unlock()

	if err := reqCtx.Err(); err != nil {
		s.dropPending(name, sess)
		return liveDoneError(ctx, sess, err)
	}
	stream := n9m.StreamMain
	if sess.sub {
		stream = n9m.StreamSub
	}
	payload, err := n9m.RequestLive(n9m.LiveRequest{
		Session:    link.session,
		Channel:    sess.channel,
		Audio:      sess.audio,
		IPAndPort:  s.opts.MediaAddr,
		StreamName: name,
		Stream:     stream,
	})
	if err != nil {
		s.dropPending(name, sess)
		return err
	}
	if err := reqCtx.Err(); err != nil {
		s.dropPending(name, sess)
		return liveDoneError(ctx, sess, err)
	}
	res, err := link.ask(reqCtx, n9m.OpRequestAliveVideo, payload)
	if err != nil {
		s.dropPending(name, sess)
		if cerr := liveDoneError(ctx, sess, nil); cerr != nil {
			return cerr
		}
		if errors.Is(err, errLinkClosed) {
			s.liveMu.Lock()
			current := s.links[sess.ident]
			s.liveMu.Unlock()
			if current == nil {
				return ErrNotConnected
			}
		}
		return err
	}
	if res == nil {
		s.dropPending(name, sess)
		return errors.New("n9m: live request has no answer")
	}
	if cerr := liveDoneError(ctx, sess, nil); cerr != nil {
		s.dropPending(name, sess)
		return cerr
	}
	s.liveMu.Lock()
	stopped := sess.stopped || s.liveSessions[sess.liveKey] != sess
	s.liveMu.Unlock()
	if stopped {
		s.dropPending(name, sess)
		return context.Canceled
	}
	if !res.OK() {
		s.dropPending(name, sess)
		if res.ErrorCode == n9m.ErrorTaskFull {
			return fmt.Errorf("%w: %s (code %d)", errTaskFull, res.ErrorCause, res.ErrorCode)
		}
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

// liveDoneError maps a cancelled combined request context back to the caller's own
// deadline or to the session being stopped.
func liveDoneError(ctx context.Context, sess *liveSession, fallback error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if sess.ctx.Err() != nil {
		return context.Canceled
	}
	if fallback != nil {
		return fallback
	}
	return nil
}

// applyFPS puts the configured frame rate for a session's stream on a live session
// already waiting for it. A stream whose rate is unknown keeps what it had.
func (s *Server) applyFPS(ident string, main, sub map[int]float64) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	for key, sess := range s.liveSessions {
		if key.ident != ident || sess.stopped {
			continue
		}
		// Each answer carries one stream's rates; leave sessions on the other stream alone.
		if sess.sub {
			if len(sub) == 0 {
				continue
			}
		} else if len(main) == 0 {
			continue
		}
		if fps := channelFPSFor(main, sub, key.channel, sess.sub); fps > 0 {
			sess.clock.FPS = fps
		}
	}
}

func liveWait(ctx context.Context, sess *liveSession, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-sess.ctx.Done():
		return context.Canceled
	}
}

func playbackWait(ctx context.Context, sess *playbackSession, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-sess.ctx.Done():
		return context.Canceled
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

// hasSTORMResponse reports whether m carries a STORM answer rather than a request or
// an empty envelope. GETCALENDAR is not classified by the library, so both STORM
// operations are recognised here by module and RESPONSE.
func hasSTORMResponse(m *n9m.Message) bool {
	if len(m.Response) == 0 || string(m.Response) == "null" {
		return false
	}
	return m.Operation == n9m.OpQueryFileList || m.Operation == n9m.OpGetCalendar
}

// resolveStorm hands a STORM answer to the waiter holding its RESPONSE.SERIAL. It
// reports whether anybody was waiting; an answer nobody asked for stays raw. The
// waiter stays registered until its caller removes it, so a paged file list receives
// every answer carrying the same SERIAL.
func (ln *link) resolveStorm(m *n9m.Message) bool {
	var res struct {
		Serial *int `json:"SERIAL"`
	}
	if json.Unmarshal(m.Response, &res) != nil || res.Serial == nil {
		return false
	}
	ln.waitMu.Lock()
	ch := ln.stormWaiters[*res.Serial]
	ln.waitMu.Unlock()
	if ch == nil {
		return false
	}
	select {
	case ch <- m:
	default:
	}
	return true
}

// nextSerial returns the next STORM SERIAL for this link. The device echoes it in the
// answer, which is the only way the parallel arrays of a file list are matched.
func (ln *link) nextSerial() int {
	ln.waitMu.Lock()
	defer ln.waitMu.Unlock()
	ln.serial++
	if ln.serial <= 0 || ln.serial > 1<<30 {
		ln.serial = 1
	}
	return ln.serial
}

// stormPageQueue is enough buffered answers for pages already arriving while the
// caller parses the previous one.
const stormPageQueue = 32

func (ln *link) registerStormWaiter(serial int, ch chan *n9m.Message) error {
	ln.waitMu.Lock()
	defer ln.waitMu.Unlock()
	if ln.stormWaiters == nil {
		ln.stormWaiters = map[int]chan *n9m.Message{}
	}
	if ln.stormWaiters[serial] != nil {
		return fmt.Errorf("n9m: STORM serial %d is already waiting for an answer", serial)
	}
	ln.stormWaiters[serial] = ch
	return nil
}

func (ln *link) unregisterStormWaiter(serial int, ch chan *n9m.Message) {
	ln.waitMu.Lock()
	if ln.stormWaiters[serial] == ch {
		delete(ln.stormWaiters, serial)
	}
	ln.waitMu.Unlock()
}

// askStorm sends one STORM command and waits for the answer with the same SERIAL.
func (ln *link) askStorm(ctx context.Context, serial int, payload []byte) (*n9m.Message, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	ch := make(chan *n9m.Message, 1)
	if err := ln.registerStormWaiter(serial, ch); err != nil {
		return nil, err
	}
	defer ln.unregisterStormWaiter(serial, ch)
	if err := ln.writeJSON(payload); err != nil {
		return nil, err
	}
	select {
	case m := <-ch:
		return m, nil
	case <-ln.done:
		return nil, errLinkClosed
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// askStormPages sends one STORM command and collects every answer for its SERIAL
// until LASTRECORD says the list is complete; a missing LASTRECORD counts as last.
func (ln *link) askStormPages(ctx context.Context, serial int, payload []byte) ([]*n9m.Message, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	ch := make(chan *n9m.Message, stormPageQueue)
	if err := ln.registerStormWaiter(serial, ch); err != nil {
		return nil, err
	}
	defer ln.unregisterStormWaiter(serial, ch)
	if err := ln.writeJSON(payload); err != nil {
		return nil, err
	}
	var pages []*n9m.Message
	for {
		select {
		case m := <-ch:
			pages = append(pages, m)
			if stormPageLast(m) {
				return pages, nil
			}
		case <-ln.done:
			return nil, errLinkClosed
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func stormPageLast(m *n9m.Message) bool {
	var res struct {
		LastRecord *int `json:"LASTRECORD"`
	}
	if json.Unmarshal(m.Response, &res) != nil {
		return true
	}
	return res.LastRecord == nil || *res.LastRecord != 0
}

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
	if err := ctx.Err(); err != nil {
		return nil, err
	}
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

	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := ln.writeJSON(payload); err != nil {
		return nil, err
	}
	select {
	case res := <-ch:
		return res, nil
	case <-ln.done:
		return nil, errLinkClosed
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (s *Server) addLink(ln *link) {
	s.liveMu.Lock()
	s.links[ln.ident] = ln
	s.liveMu.Unlock()
}

// linkClosed forgets a control link and ends the live session of a recorder that is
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
				sess.cancel()
			}
		}
	}
	s.liveMu.Unlock()
	if current {
		s.stopPlaybackForLink(ln.ident)
	}
	for _, sess := range sessions {
		s.stopSession(sess)
	}
}

// Busy reports whether a live or playback session is running on the channel.
func (s *Server) Busy(ident string, channel int) bool {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	if sess := s.liveSessions[liveKey{ident, channel}]; sess != nil && !sess.stopped {
		return true
	}
	if sess := s.playbackSessions[playbackKey{ident, channel}]; sess != nil && !sess.stopped {
		return true
	}
	return false
}

func (s *Server) stopLive(ident string, channel int) {
	key := liveKey{ident: ident, channel: channel}
	s.liveMu.Lock()
	if sess := s.liveSessions[key]; sess != nil {
		sess.cancel()
	}
	s.liveMu.Unlock()
	lock := s.identLock(ident)
	lock.Lock()
	defer lock.Unlock()
	s.liveMu.Lock()
	sess := s.liveSessions[key]
	s.liveMu.Unlock()
	if sess != nil {
		s.stopSessionLocked(sess)
	}
}

func (s *Server) stopSession(sess *liveSession) {
	if sess == nil {
		return
	}
	lock := s.identLock(sess.ident)
	lock.Lock()
	defer lock.Unlock()
	s.stopSessionLocked(sess)
}

func (s *Server) stopSessionLocked(sess *liveSession) bool {
	if sess == nil {
		return false
	}
	s.liveMu.Lock()
	if sess.stopped {
		done := sess.stoppedDone
		s.liveMu.Unlock()
		if done != nil {
			<-done
		}
		return false
	}
	sess.stopped = true
	media := sess.media
	hadMedia := media != nil
	sess.media = nil
	if s.liveSessions[sess.liveKey] == sess {
		delete(s.liveSessions, sess.liveKey)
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
	return hadMedia
}

func (s *Server) stopAllLive() {
	s.liveMu.Lock()
	sessions := make([]*liveSession, 0, len(s.liveSessions))
	for _, sess := range s.liveSessions {
		sessions = append(sessions, sess)
		sess.cancel()
	}
	s.liveMu.Unlock()
	for _, sess := range sessions {
		s.stopSession(sess)
	}
}
