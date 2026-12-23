package n9mlink

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"sync"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/n9m"
	"github.com/assettrackhq/n9m/annexb"
)

// playbackDialWait is how long one recorded segment waits for the recorder to dial its
// media connection before the order is said again, matching the JT/T playback retry.
const playbackDialWait = 4 * time.Second

// playbackTries is how many times one segment order is said before giving up on its dial.
const playbackTries = 3

var errPlaybackTaskFull = errors.New("n9m: recorder refused REQUESTREMOTEPLAYBACK: TASK FULL")

type playbackKey struct {
	ident   string
	channel int
}

type playbackSegment struct {
	Start  string
	End    string
	Length time.Duration
}

type playbackRequest struct {
	ident      string
	channel    int
	sessionID  string
	session    *playbackSession
	segment    playbackSegment
	streamName string
	done       chan struct{}
	doneOnce   sync.Once
	// claimed is set once a media connection passes every check, guarded by liveMu.
	claimed bool
}

func (r *playbackRequest) finish() { r.doneOnce.Do(func() { close(r.done) }) }

type playbackSession struct {
	ident   string
	channel int
	stream  n9m.StreamType
	window  time.Duration

	ctx    context.Context
	cancel context.CancelFunc
	done   chan struct{}
	// doneOnce lets an aborted start and a finished run both close done.
	doneOnce sync.Once

	feedMu sync.Mutex
	codec  uint8
	clock  annexb.Clock

	// The fields below are guarded by Server.liveMu.
	stopped    bool
	streamName string
	media      net.Conn
	current    *playbackRequest
}

// Playback starts playing the card's recording for channel over the requested window.
// The recorder only plays exact file-list segments, so the list is asked first, the
// segments overlapping the window are queued, and the first order is sent before this
// returns: the media connection that answers it is served like live video and fed into
// the same writer. It returns the first stream name.
func (s *Server) Playback(ctx context.Context, ident string, channel int, from, to time.Time) (string, error) {
	return s.PlaybackStream(ctx, ident, channel, from, to, "main")
}

// PlaybackStream starts playback on the requested stream: "sub" is the recorder's
// lower-resolution copy and anything else is its main recording.
func (s *Server) PlaybackStream(ctx context.Context, ident string, channel int, from, to time.Time, stream string) (string, error) {
	streamType := n9m.StreamMain
	if stream == "sub" {
		streamType = n9m.StreamSub
	}
	if channel < 1 || channel > 31 {
		return "", fmt.Errorf("%w: channel %d", n9m.ErrCommand, channel)
	}
	if from.IsZero() || to.IsZero() || to.Before(from) {
		return "", fmt.Errorf("%w: invalid playback window", n9m.ErrCommand)
	}
	// A card playback replaces whatever was streaming on that channel: the recorder
	// has one media task slot, so the live socket must be let go first.
	s.stopLive(ident, channel)

	lock := s.identLock(ident)
	lock.Lock()
	defer lock.Unlock()

	// Stop any playback already on the channel once the lock is held, before storing
	// the new session, so two concurrent starts cannot orphan the first one.
	s.liveMu.Lock()
	old := s.playbackSessions[playbackKey{ident, channel}]
	s.liveMu.Unlock()
	if old != nil {
		_ = s.stopPlaybackLocked(ctx, old)
	}

	clips, err := s.queryFileList(ctx, ident, channel, from, to)
	if err != nil {
		return "", err
	}
	s.liveMu.Lock()
	ln := s.links[ident]
	s.liveMu.Unlock()
	if ln == nil {
		return "", ErrNotConnected
	}
	loc, err := ln.recorderLocation()
	if err != nil {
		return "", err
	}
	var segments []playbackSegment
	for _, clip := range clips {
		start := clip.From
		if from.After(start) {
			start = from
		}
		end := clip.To
		if to.Before(end) {
			end = to
		}
		if !end.After(start) {
			continue
		}
		segments = append(segments, playbackSegment{
			Start:  n9m.FormatTime(start.In(loc)),
			End:    n9m.FormatTime(end.In(loc)),
			Length: end.Sub(start),
		})
	}
	if len(segments) == 0 {
		return "", ErrNoRecording
	}

	sessCtx, cancel := context.WithCancel(context.Background())
	sess := &playbackSession{
		ident: ident, channel: channel, stream: streamType, window: to.Sub(from),
		ctx: sessCtx, cancel: cancel, done: make(chan struct{}),
	}
	s.liveMu.Lock()
	s.playbackSessions[playbackKey{ident, channel}] = sess
	s.liveMu.Unlock()

	first, err := s.requestPlaybackSegment(ctx, sess, segments[0])
	if err != nil {
		s.abortPlayback(sess)
		return "", err
	}
	go s.runPlayback(sess, first, segments[1:])
	return first.streamName, nil
}

// PlaybackDone returns a channel closed when the channel's current playback session
// ends. When no playback is running it returns a closed channel.
func (s *Server) PlaybackDone(ident string, channel int) <-chan struct{} {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	if sess := s.playbackSessions[playbackKey{ident, channel}]; sess != nil {
		return sess.done
	}
	done := make(chan struct{})
	close(done)
	return done
}

// StopPlayback ends a card playback on a channel: it closes the media socket, closes
// the writer, and tells the recorder to stop. A recorder whose playback already ended
// answers ERRORCODE 40, which is the same outcome.
func (s *Server) StopPlayback(ctx context.Context, ident string, channel int) error {
	key := playbackKey{ident, channel}
	s.liveMu.Lock()
	sess := s.playbackSessions[key]
	if sess == nil {
		s.liveMu.Unlock()
		return nil
	}
	streamName := sess.streamName
	media := s.stopPlaybackSessionLocked(sess)
	s.liveMu.Unlock()
	sess.cancel()
	if media != nil {
		_ = media.Close()
	}
	var stopErr error
	if streamName != "" {
		lock := s.identLock(ident)
		lock.Lock()
		stopCtx, cancel := context.WithTimeout(ctx, s.commandWait)
		stopErr = s.stopPlaybackStream(stopCtx, ident, channel, streamName)
		cancel()
		lock.Unlock()
		if stopErr != nil && !errors.Is(stopErr, ErrNotConnected) {
			slog.Warn("n9m playback stop", slog.String("ident", ident), slog.Int("channel", channel), slog.Any("err", stopErr))
		}
	}
	select {
	case <-sess.done:
	case <-ctx.Done():
	}
	return stopErr
}

// stopPlaybackLocked ends one playback while the caller holds identLock. It takes the
// session out of the maps, closes its media socket, tells the recorder to stop and
// waits for the run loop to end so a following order starts on a quiet channel.
func (s *Server) stopPlaybackLocked(ctx context.Context, sess *playbackSession) error {
	s.liveMu.Lock()
	streamName := sess.streamName
	media := s.stopPlaybackSessionLocked(sess)
	s.liveMu.Unlock()
	sess.cancel()
	if media != nil {
		_ = media.Close()
	}
	var stopErr error
	if streamName != "" {
		stopCtx, cancel := context.WithTimeout(ctx, s.commandWait)
		stopErr = s.stopPlaybackStream(stopCtx, sess.ident, sess.channel, streamName)
		cancel()
		if stopErr != nil && !errors.Is(stopErr, ErrNotConnected) {
			slog.Warn("n9m playback stop", slog.String("ident", sess.ident),
				slog.Int("channel", sess.channel), slog.Any("err", stopErr))
		}
	}
	select {
	case <-sess.done:
	case <-ctx.Done():
	}
	return stopErr
}

// stopPlaybackSessionLocked takes a session out of the maps. The caller holds liveMu.
func (s *Server) stopPlaybackSessionLocked(sess *playbackSession) net.Conn {
	if sess.stopped {
		return nil
	}
	sess.stopped = true
	key := playbackKey{sess.ident, sess.channel}
	if s.playbackSessions[key] == sess {
		delete(s.playbackSessions, key)
	}
	for name, req := range s.pendingPlaybacks {
		if req.session == sess {
			delete(s.pendingPlaybacks, name)
		}
	}
	media := sess.media
	sess.media = nil
	sess.streamName = ""
	sess.current = nil
	return media
}

// stopPlaybackStream sends CONTROLREMOTEPLAYBACK. The caller holds identLock.
func (s *Server) stopPlaybackStream(ctx context.Context, ident string, channel int, streamName string) error {
	s.liveMu.Lock()
	ln := s.links[ident]
	s.liveMu.Unlock()
	if ln == nil {
		return ErrNotConnected
	}
	res, err := ln.ask(ctx, n9m.OpControlRemotePlayback, n9m.StopPlayback(ln.session, channel, streamName))
	if err != nil {
		return err
	}
	if res == nil {
		return nil
	}
	if !res.OK() && res.ErrorCode != n9m.ErrorNoTask {
		return &RefusalError{Operation: n9m.OpControlRemotePlayback, ErrorCode: res.ErrorCode, ErrorCause: res.ErrorCause}
	}
	return nil
}

// lockIdent waits for the recorder's command lock while ctx is live, so a stopped
// playback loop cannot block another order's teardown.
func (s *Server) lockIdent(ctx context.Context, ident string) bool {
	lock := s.identLock(ident)
	for {
		if lock.TryLock() {
			return true
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(liveLockRetry):
		}
	}
}

// stopPlaybackStreamSerialised stops one stream without its caller already holding
// identLock, as the normal segment end does.
func (s *Server) stopPlaybackStreamSerialised(ctx context.Context, ident string, channel int, streamName string) {
	if !s.lockIdent(ctx, ident) {
		return
	}
	lock := s.identLock(ident)
	defer lock.Unlock()
	stopCtx, cancel := context.WithTimeout(context.Background(), s.commandWait)
	defer cancel()
	if err := s.stopPlaybackStream(stopCtx, ident, channel, streamName); err != nil && !errors.Is(err, ErrNotConnected) {
		slog.Warn("n9m playback stop", slog.String("ident", ident), slog.Int("channel", channel), slog.Any("err", err))
	}
}

func (s *Server) abortPlayback(sess *playbackSession) {
	s.liveMu.Lock()
	media := s.stopPlaybackSessionLocked(sess)
	s.liveMu.Unlock()
	sess.cancel()
	if media != nil {
		_ = media.Close()
	}
	sess.feedMu.Lock()
	if s.opts.Live != nil {
		s.opts.Live.EndFeed(sess.ident, sess.channel)
	}
	sess.feedMu.Unlock()
	sess.doneOnce.Do(func() { close(sess.done) })
}

// endPlayback is runPlayback's last act: drop the session and end the media writer so
// a recording is finished and a viewer's playlist lingers before it is swept.
func (s *Server) endPlayback(sess *playbackSession) {
	s.liveMu.Lock()
	media := s.stopPlaybackSessionLocked(sess)
	s.liveMu.Unlock()
	sess.cancel()
	if media != nil {
		_ = media.Close()
	}
	sess.feedMu.Lock()
	if s.opts.Live != nil {
		s.opts.Live.EndFeed(sess.ident, sess.channel)
	}
	sess.feedMu.Unlock()
	sess.doneOnce.Do(func() { close(sess.done) })
}

// playbackPayload is n9m.RequestPlayback with STREAMTYPE chosen. The library fixes
// playback to the main stream; the recorder accepts 0 for its sub stream.
func playbackPayload(session string, channel int, start, end, addr, streamName string, stream n9m.StreamType) ([]byte, error) {
	if channel < 1 || start == "" || end == "" || addr == "" || streamName == "" ||
		(stream != n9m.StreamSub && stream != n9m.StreamMain) {
		return nil, n9m.ErrCommand
	}
	return json.Marshal(struct {
		Module    string `json:"MODULE"`
		Operation string `json:"OPERATION"`
		Parameter struct {
			Channel    int    `json:"CHANNEL"`
			StartTime  string `json:"STARTTIME"`
			EndTime    string `json:"ENDTIME"`
			IPAndPort  string `json:"IPANDPORT"`
			StreamName string `json:"STREAMNAME"`
			StreamType int    `json:"STREAMTYPE"`
			VideoType  int    `json:"VIDEOTYPE"`
			PBST       int    `json:"PBST"`
		} `json:"PARAMETER"`
		Session string `json:"SESSION"`
	}{
		Module:    n9m.ModuleMediaStream,
		Operation: n9m.OpRequestRemotePlayback,
		Parameter: struct {
			Channel    int    `json:"CHANNEL"`
			StartTime  string `json:"STARTTIME"`
			EndTime    string `json:"ENDTIME"`
			IPAndPort  string `json:"IPANDPORT"`
			StreamName string `json:"STREAMNAME"`
			StreamType int    `json:"STREAMTYPE"`
			VideoType  int    `json:"VIDEOTYPE"`
			PBST       int    `json:"PBST"`
		}{
			Channel: channel, StartTime: start, EndTime: end, IPAndPort: addr,
			StreamName: streamName, StreamType: int(stream), VideoType: 2, PBST: 0,
		},
		Session: session,
	})
}

// requestPlaybackSegment sends one REQUESTREMOTEPLAYBACK with a fresh stream name and
// retries TASK FULL with the same growing slot-free wait live uses.
func (s *Server) requestPlaybackSegment(ctx context.Context, sess *playbackSession, seg playbackSegment) (*playbackRequest, error) {
	var last error
	for attempt := 0; attempt < liveTaskFullAttempts; attempt++ {
		if attempt > 0 {
			if err := playbackWait(ctx, sess, liveSlotFreeWait*time.Duration(attempt)); err != nil {
				if sess.ctx.Err() != nil {
					return nil, context.Canceled
				}
				if errors.Is(ctx.Err(), context.DeadlineExceeded) {
					return nil, fmt.Errorf("%w: %v", ErrBusy, last)
				}
				return nil, err
			}
		}
		req, err := s.requestPlaybackOnce(ctx, sess, seg)
		if err == nil {
			return req, nil
		}
		last = err
		if !errors.Is(err, errPlaybackTaskFull) {
			return nil, err
		}
	}
	return nil, fmt.Errorf("%w: %v", ErrBusy, last)
}

func (s *Server) requestPlaybackOnce(ctx context.Context, sess *playbackSession, seg playbackSegment) (*playbackRequest, error) {
	s.liveMu.Lock()
	if sess.stopped {
		s.liveMu.Unlock()
		return nil, context.Canceled
	}
	ln := s.links[sess.ident]
	if ln == nil {
		s.liveMu.Unlock()
		return nil, ErrNotConnected
	}
	name := n9m.StreamName(n9m.StreamPlayback, sess.ident, sess.channel, n9m.RandomSuffix())
	req := &playbackRequest{
		ident: sess.ident, channel: sess.channel, sessionID: ln.session, session: sess,
		segment: seg, streamName: name, done: make(chan struct{}),
	}
	s.pendingPlaybacks[name] = req
	sess.streamName = name
	sess.current = req
	linkSession := ln.session
	s.liveMu.Unlock()

	payload, err := playbackPayload(linkSession, sess.channel, seg.Start, seg.End,
		s.opts.MediaAddr, name, sess.stream)
	if err != nil {
		s.withdrawPlaybackRequest(req)
		return nil, err
	}
	reqCtx, cancel := context.WithCancel(ctx)
	stopSess := context.AfterFunc(sess.ctx, cancel)
	defer func() {
		stopSess()
		cancel()
	}()

	res, err := ln.ask(reqCtx, n9m.OpRequestRemotePlayback, payload)
	if err != nil {
		s.withdrawPlaybackRequest(req)
		if sess.ctx.Err() != nil {
			return nil, context.Canceled
		}
		if errors.Is(err, errLinkClosed) {
			s.liveMu.Lock()
			current := s.links[sess.ident]
			s.liveMu.Unlock()
			if current == nil {
				return nil, ErrNotConnected
			}
		}
		return nil, err
	}
	if res == nil {
		s.withdrawPlaybackRequest(req)
		return nil, errors.New("n9m: playback request has no answer")
	}
	if !res.OK() {
		s.withdrawPlaybackRequest(req)
		if res.ErrorCode == n9m.ErrorTaskFull {
			return nil, fmt.Errorf("%w: %s (code %d)", errPlaybackTaskFull, res.ErrorCause, res.ErrorCode)
		}
		return nil, &RefusalError{Operation: n9m.OpRequestRemotePlayback, ErrorCode: res.ErrorCode, ErrorCause: res.ErrorCause}
	}
	return req, nil
}

func (s *Server) withdrawPlaybackRequest(req *playbackRequest) {
	s.liveMu.Lock()
	if s.pendingPlaybacks[req.streamName] == req {
		delete(s.pendingPlaybacks, req.streamName)
	}
	sess := req.session
	if sess != nil && sess.current == req {
		sess.current = nil
		if sess.streamName == req.streamName {
			sess.streamName = ""
		}
	}
	s.liveMu.Unlock()
}

// runPlayback finishes the segments in order, sending each next order only after the
// previous media connection has closed and given the slot a second to free. Once all
// segments are in, the writer stays open until the requested wall window has passed so
// a viewer's playlist outlives a playback the recorder delivered faster than real time.
func (s *Server) runPlayback(sess *playbackSession, req *playbackRequest, rest []playbackSegment) {
	defer s.endPlayback(sess)
	window := time.NewTimer(sess.window)
	defer window.Stop()

	for {
		doneReq, err := s.waitPlaybackSegment(sess, req)
		req = doneReq
		if err != nil {
			if sess.ctx.Err() == nil {
				slog.Warn("n9m playback ended early", slog.String("ident", sess.ident),
					slog.Int("channel", sess.channel), slog.Any("err", err))
			}
			return
		}
		if sess.ctx.Err() != nil {
			return
		}
		if req.streamName != "" {
			s.withdrawPlaybackRequest(req)
			s.stopPlaybackStreamSerialised(sess.ctx, sess.ident, sess.channel, req.streamName)
		}
		if len(rest) == 0 {
			break
		}
		if err := playbackWait(sess.ctx, sess, liveSlotFreeWait); err != nil {
			return
		}
		if !s.lockIdent(sess.ctx, sess.ident) {
			return
		}
		lock := s.identLock(sess.ident)
		if sess.ctx.Err() != nil {
			lock.Unlock()
			return
		}
		ctx, cancel := context.WithTimeout(sess.ctx, s.commandWait)
		next, err := s.requestPlaybackSegment(ctx, sess, rest[0])
		cancel()
		lock.Unlock()
		if err != nil {
			slog.Warn("n9m playback next segment", slog.String("ident", sess.ident),
				slog.Int("channel", sess.channel), slog.Any("err", err))
			return
		}
		rest = rest[1:]
		req = next
	}

	select {
	case <-sess.ctx.Done():
	case <-window.C:
	}
}

// waitPlaybackSegment waits for the current segment's media to be read, saying the
// order again if the recorder has not dialled after playbackDialWait, as a parked
// recorder needs. Before ordering again it stops the withdrawn stream name so the
// recorder's one media task slot is free for the retry.
func (s *Server) waitPlaybackSegment(sess *playbackSession, req *playbackRequest) (*playbackRequest, error) {
	for attempts := 1; ; attempts++ {
		s.liveMu.Lock()
		pending := s.pendingPlaybacks[req.streamName] == req && !sess.stopped
		s.liveMu.Unlock()
		if !pending {
			select {
			case <-req.done:
				return req, nil
			case <-sess.ctx.Done():
				return req, sess.ctx.Err()
			}
		}
		timer := time.NewTimer(playbackDialWait)
		retry := false
		select {
		case <-req.done:
			timer.Stop()
			s.liveMu.Lock()
			claimed := req.claimed
			still := s.pendingPlaybacks[req.streamName] == req && !sess.stopped
			s.liveMu.Unlock()
			if claimed || !still {
				return req, nil
			}
			// A refused claim finished this request while its pending entry stayed:
			// treat it like a dial that never came and order the segment again.
			retry = true
		case <-sess.ctx.Done():
			timer.Stop()
			return req, sess.ctx.Err()
		case <-timer.C:
			s.liveMu.Lock()
			still := s.pendingPlaybacks[req.streamName] == req && !sess.stopped
			s.liveMu.Unlock()
			if !still {
				continue
			}
			retry = true
		}
		if !retry {
			continue
		}
		s.withdrawPlaybackRequest(req)
		if attempts >= playbackTries {
			return req, fmt.Errorf("n9m: recorder never dialled playback for %s", req.streamName)
		}
		if !s.lockIdent(sess.ctx, sess.ident) {
			return req, sess.ctx.Err()
		}
		lock := s.identLock(sess.ident)
		if sess.ctx.Err() != nil {
			lock.Unlock()
			return req, sess.ctx.Err()
		}
		stopCtx, cancelStop := context.WithTimeout(sess.ctx, s.commandWait)
		if err := s.stopPlaybackStream(stopCtx, sess.ident, sess.channel, req.streamName); err != nil && !errors.Is(err, ErrNotConnected) {
			slog.Warn("n9m playback stop", slog.String("ident", sess.ident),
				slog.Int("channel", sess.channel), slog.Any("err", err))
		}
		cancelStop()
		ctx, cancel := context.WithTimeout(sess.ctx, s.commandWait)
		next, err := s.requestPlaybackSegment(ctx, sess, req.segment)
		cancel()
		lock.Unlock()
		if err != nil {
			return req, err
		}
		req = next
	}
}

// claimPlaybackStream consumes a pending playback stream name for a media connection.
func (s *Server) claimPlaybackStream(name, sessionID string) (*playbackRequest, bool) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	req := s.pendingPlaybacks[name]
	if req == nil {
		return nil, false
	}
	sess := req.session
	if sess == nil || sess.stopped || s.playbackSessions[playbackKey{sess.ident, sess.channel}] != sess {
		req.finish()
		return nil, false
	}
	if req.ident != sess.ident || req.channel != sess.channel || req.sessionID != sessionID || sess.current != req {
		req.finish()
		return nil, false
	}
	if s.links[req.ident] == nil || !s.opts.Allow.AllowsN9M(req.ident) {
		req.finish()
		return nil, false
	}
	delete(s.pendingPlaybacks, name)
	req.claimed = true
	return req, true
}

func (s *Server) attachPlaybackMedia(sess *playbackSession, c net.Conn) (net.Conn, bool) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	if sess.stopped || s.playbackSessions[playbackKey{sess.ident, sess.channel}] != sess {
		return nil, false
	}
	old := sess.media
	sess.media = c
	return old, true
}

func (s *Server) detachPlaybackMedia(sess *playbackSession, c net.Conn) {
	s.liveMu.Lock()
	if sess.media == c {
		sess.media = nil
	}
	s.liveMu.Unlock()
}

// servePlaybackMedia answers the CREATESTREAM handshake for a playback request and
// feeds the recorder's framed pictures into the media writer until this segment has
// played its requested part.
func (s *Server) servePlaybackMedia(req *playbackRequest, c net.Conn, br *bufio.Reader, m *n9m.Message) {
	defer req.finish()
	sess := req.session
	old, ok := s.attachPlaybackMedia(sess, c)
	if !ok {
		return
	}
	if old != nil && old != c {
		_ = old.Close()
	}
	addr := c.RemoteAddr().String()
	s.gate.Admit(addr)
	s.conns.Name(addr, req.ident)

	ack, err := n9m.AppendFrame(nil, n9m.AckCreateStream(m.Session, req.streamName))
	if err != nil {
		return
	}
	_ = c.SetWriteDeadline(time.Now().Add(writeWait))
	if _, err := c.Write(ack); err != nil {
		return
	}
	if s.opts.Live != nil {
		s.readPlaybackMedia(req, c, br)
	}
	s.detachPlaybackMedia(sess, c)
	_ = c.Close()
}

// configuredFPS returns the frame rate of the session's requested stream. The sub
// stream falls back to the main rate inside fpsForStream when the recorder did not
// report one.
func (sess *playbackSession) configuredFPS(ln *link) float64 {
	return ln.fpsForStream(sess.channel, sess.stream == n9m.StreamSub)
}

func (s *Server) playbackFPS(sess *playbackSession) float64 {
	sess.feedMu.Lock()
	defer sess.feedMu.Unlock()
	if sess.clock.FPS > 0 {
		return sess.clock.FPS
	}
	s.liveMu.Lock()
	ln := s.links[sess.ident]
	s.liveMu.Unlock()
	if ln != nil {
		if fps := sess.configuredFPS(ln); fps > 0 {
			sess.clock.FPS = fps
			return fps
		}
	}
	return annexb.DefaultFPS
}

func (s *Server) readPlaybackMedia(req *playbackRequest, c net.Conn, r *bufio.Reader) {
	sess := req.session
	seg := req.segment
	fps := s.playbackFPS(sess)
	media := n9m.NewMediaReader(r)
	var index int64
	var firstPos time.Duration
	started := false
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
		pos := time.Duration(float64(index) * float64(time.Second) / fps)
		index++
		if !started {
			if !pic.Key {
				continue
			}
			started = true
			firstPos = pos
		}
		if pos >= firstPos+seg.Length {
			return
		}
		if !s.feedPlaybackFrame(sess, c, pic.AnnexB, pic.Key) {
			return
		}
	}
}

func (s *Server) feedPlaybackFrame(sess *playbackSession, c net.Conn, frame []byte, keyFrame bool) bool {
	sess.feedMu.Lock()
	defer sess.feedMu.Unlock()
	s.liveMu.Lock()
	if sess.stopped || sess.media != c {
		s.liveMu.Unlock()
		return false
	}
	// Only a frame that passes the codec check below reaches the timestamp, so only
	// it needs the clock rate; an unknown codec on a non-key frame returns early.
	if (sess.codec != 0 || keyFrame) && sess.clock.FPS <= 0 {
		if ln := s.links[sess.ident]; ln != nil {
			if fps := sess.configuredFPS(ln); fps > 0 {
				sess.clock.FPS = fps
			}
		}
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
	at := uint64(sess.clock.Next() / time.Millisecond)
	s.liveMu.Unlock()
	if fallback {
		slog.Info("n9m playback codec unknown; falling back to H.264",
			slog.String("ident", sess.ident), slog.Int("channel", sess.channel))
	}
	if s.opts.Live == nil {
		return true
	}
	if err := s.opts.Live.Feed(sess.ident, sess.channel, codec, frame, keyFrame, at); err != nil {
		slog.Warn("n9m playback feed", slog.String("ident", sess.ident), slog.Int("channel", sess.channel), slog.Any("err", err))
	}
	return true
}

// stopAllPlayback ends every card playback when the listener closes.
func (s *Server) stopAllPlayback() {
	s.liveMu.Lock()
	sessions := make([]*playbackSession, 0, len(s.playbackSessions))
	for _, sess := range s.playbackSessions {
		sessions = append(sessions, sess)
	}
	s.liveMu.Unlock()
	for _, sess := range sessions {
		sess.cancel()
		s.liveMu.Lock()
		media := s.stopPlaybackSessionLocked(sess)
		s.liveMu.Unlock()
		if media != nil {
			_ = media.Close()
		}
	}
	for _, sess := range sessions {
		<-sess.done
	}
}

// stopPlaybackForLink ends the playbacks of a recorder whose control link closed.
func (s *Server) stopPlaybackForLink(ident string) {
	s.liveMu.Lock()
	var sessions []*playbackSession
	for key, sess := range s.playbackSessions {
		if key.ident != ident {
			continue
		}
		sessions = append(sessions, sess)
		if media := s.stopPlaybackSessionLocked(sess); media != nil {
			_ = media.Close()
		}
	}
	s.liveMu.Unlock()
	for _, sess := range sessions {
		sess.cancel()
	}
}
