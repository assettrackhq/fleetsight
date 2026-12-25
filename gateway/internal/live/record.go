// Keeping a live session: one fragmented MP4 written from the frames already on their way to HLS.
// Not the segments — an hour of one-second .ts files is 3600 objects and a bill made of requests.
package live

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"sync/atomic"
	"time"
)

// Recording is what a session left behind: one file, and what it is of.
type Recording struct {
	Ident   string
	Channel int
	// UTC is true when the frames were fed from a recorder whose clock was already UTC.
	UTC bool
	// RequestID and FootageAt are set on a card pull played back into a recording: the
	// platform's request it answers, and when the footage itself was filmed.
	RequestID string
	FootageAt time.Time
	Path      string
	StartedAt time.Time
	EndedAt   time.Time
	SizeBytes int64
	// FilmedMs is the footage's own length by the camera's clock. Playback off a card
	// arrives faster or slower than it was filmed, so the wall clock says how long the
	// transfer took, not how long the clip is.
	FilmedMs int64
}

func (r Recording) DurationMs() int64 {
	if r.FilmedMs > 0 {
		return r.FilmedMs
	}
	return r.EndedAt.Sub(r.StartedAt).Milliseconds()
}

// ArmRecord remembers that this channel must be kept as soon as its stream
// opens. A record flag on the start command would otherwise have nothing to act
// on: the 0x9101 answer returns before the camera dials.
func (s *Server) ArmRecord(ident string, channel int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := chanKey(ident, channel)
	// A live viewer's order does not take the place of a card pull waiting for its camera.
	if s.pending[key].RequestID != "" {
		return
	}
	s.pending[key] = Arm{}
}

// Arm is what a recording armed before the camera dials will be: a plain one, or the
// answer to a card pull.
type Arm struct {
	RequestID string
	FootageAt time.Time
}

// ArmPull arms a recording that answers a card pull played back over the media server.
func (s *Server) ArmPull(ident string, channel int, arm Arm) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pending[chanKey(ident, channel)] = arm
}

// DisarmRecord drops the intent: stopping the stream before it opened. A card pull's intent
// stays: a live viewer leaving is not the pull being called off.
func (s *Server) DisarmRecord(ident string, channel int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := chanKey(ident, channel)
	if s.pending[key].RequestID == "" {
		delete(s.pending, key)
	}
}

// Pulling says whether this channel is playing back a card pull, or waiting for one to dial:
// live orders for it would cut the footage somebody asked for.
func (s *Server) Pulling(ident string, channel int) bool {
	s.mu.Lock()
	key := chanKey(ident, channel)
	armed := s.pending[key].RequestID != ""
	w := s.writers[key]
	s.mu.Unlock()
	if armed {
		return true
	}
	if w == nil {
		return false
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.rec != nil && w.rec.arm.RequestID != ""
}

// EndPull stops the card pull answering requestID when its window has played, or drops its
// intent when the camera never dialled. Only the pull itself ends a pull: a later pull on the
// same channel is not this one's to end.
func (s *Server) EndPull(ident string, channel int, requestID string) {
	if requestID == "" {
		return
	}
	s.mu.Lock()
	key := chanKey(ident, channel)
	if s.pending[key].RequestID == requestID {
		delete(s.pending, key)
	}
	w := s.latest[key]
	defer s.keepOrder(key)()
	s.mu.Unlock()
	if w != nil {
		_, _ = w.stopRecordingOf(requestID)
	}
}

// keepOrder makes Close wait for a stop order on a running writer, until the returned func is
// called. A writer already taken off the server is counted by whoever took it, and nothing may
// be added once Close waits. Called with s.mu held.
func (s *Server) keepOrder(key string) (done func()) {
	if s.writers[key] == nil {
		return func() {}
	}
	s.kept.Add(1)
	return s.kept.Done
}

// Record starts or stops keeping this channel. It is a button rather than a setting on
// purpose: a stream nobody asked to keep costs a segment's disk for six seconds and then
// nothing, and one that is kept costs storage for as long as the client's retention says.
// ErrNothingToRecord is a record order with nothing under it: no stream on the channel, or a
// stop for a channel nobody is recording. Any other error from Record is a fault.
var ErrNothingToRecord = errors.New("nothing to record")

func (s *Server) Record(ident string, channel int, on bool) (*Recording, error) {
	key := chanKey(ident, channel)
	s.mu.Lock()
	w := s.writers[key]
	arm, armed := s.pending[key]
	if w == nil {
		// Stopping what never opened is the pending intent going away, not a fault:
		// the person changed their mind while the camera was still dialling.
		if !on && armed {
			if arm.RequestID == "" {
				delete(s.pending, key)
			}
			s.mu.Unlock()
			return nil, nil
		}
		// The stream has ended, and its recording may still be on its way to a file.
		if !on {
			w = s.latest[key]
		}
	}
	if !on {
		defer s.keepOrder(key)()
	}
	s.mu.Unlock()
	if w == nil {
		return nil, fmt.Errorf("%w: no live stream for %s channel %d", ErrNothingToRecord, ident, channel)
	}
	if on {
		return nil, w.startRecording(s.opts.recordDir(), ident, channel, Arm{})
	}
	return w.stopRecording()
}

// Recording says whether this channel is being kept, for a screen that has to show it.
// An armed intent counts: the camera was told to keep, it just has not dialled yet.
func (s *Server) Recording(ident string, channel int) bool {
	s.mu.Lock()
	key := chanKey(ident, channel)
	if _, armed := s.pending[key]; armed {
		s.mu.Unlock()
		return true
	}
	w := s.writers[key]
	s.mu.Unlock()
	if w == nil {
		return false
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.rec != nil
}

func (o Options) recordDir() string { return filepath.Join(o.Dir, "recordings") }

// recorded hands the finished file to whoever wired a collector, off the caller's path:
// a hundred megabytes going to a bucket is not something a button press waits for.
func (s *Server) recorded(r Recording) {
	if s.opts.Recorded == nil {
		s.log.Warn("a live recording was made and nothing is configured to keep it", slog.String("path", r.Path))
		return
	}
	s.kept.Add(1)
	go func() {
		defer s.kept.Done()
		s.opts.Recorded(r)
	}()
}

// recorder is the second ffmpeg: the same frames, one file, no segments.
type recorder struct {
	cmd      *exec.Cmd
	in       pipe
	path     string
	channel  int
	ident    string
	utc      bool
	started  time.Time
	problems *tail
	// waiting is true until the next key frame. An MP4 that starts on a P frame opens on
	// grey blocks in every player there is.
	waiting bool
	arm     Arm
	// first and last are the camera's timestamps of the first and last frame written.
	first, last uint64
	fps         int
	// result and err are what became of the recording, readable once finished is closed:
	// the file handed over, ErrNothingToRecord when no key frame came, or why there is no file.
	result   *Recording
	err      error
	finished chan struct{}
	// answered is claimed by a stop order before it waits for the outcome, so only one order
	// is told what became of a recording: the next press of stop on a channel nobody records
	// again has nothing under it.
	answered atomic.Bool
}

func (w *writer) startRecording(dir, ident string, channel int, arm Arm) error {
	// Ordered on the pump behind every frame already accepted, so a frame sent before the
	// button was pressed never lands in the recording and one sent after it always does.
	var err error
	w.control(
		func() { err = w.beginRecording(dir, ident, channel, arm) },
		func() { err = fmt.Errorf("%w: the stream has ended", ErrNothingToRecord) },
	)
	return err
}

func (w *writer) beginRecording(dir, ident string, channel int, arm Arm) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.done {
		return fmt.Errorf("%w: the stream has ended", ErrNothingToRecord)
	}
	if w.rec != nil {
		return nil // Pressing record twice is one recording, not two.
	}
	started := time.Now().UTC()
	path := filepath.Join(dir, fmt.Sprintf("%s-%d-%s.mp4", safe(ident), channel, started.Format("20060102T150405.000000000Z")))
	rec := &recorder{path: path, ident: ident, channel: channel, utc: w.utc, started: started, problems: &tail{}, waiting: true, arm: arm, finished: make(chan struct{})}
	// Before the frame rate is known the recording waits with the stream, and starts with it.
	if w.fps > 0 {
		if err := rec.launch(w.ffmpeg, w.demuxer, w.fps, &w.taken); err != nil {
			return err
		}
		w.recFile.Store(rec.in.f)
	}
	w.rec, w.recFrom = rec, len(w.held)
	w.latest.Store(rec)
	w.log.Info("recording a live session", slog.String("camera", ident), slog.Int("channel", channel), slog.String("file", path))
	return nil
}

func (w *writer) stopRecording() (*Recording, error) {
	return w.finishRecording(nil)
}

// stopRecordingOf finishes only the recording that answers requestID.
func (w *writer) stopRecordingOf(requestID string) (*Recording, error) {
	return w.finishRecording(func(rec *recorder) bool { return rec.arm.RequestID == requestID })
}

// finishRecording answers a stop order with what became of the recording it is about, whether
// the order ended it or it ended on its own. Only one order can claim that outcome; it claims
// it before waiting, so a simultaneous order says there is nothing to record instead of waiting
// for and returning the same recording. The wait is bounded: the recording is no longer fed or
// its writer is stopping, and finish gives ffmpeg recorderWait.
func (w *writer) finishRecording(match func(*recorder) bool) (*Recording, error) {
	// The frames accepted before the stop request can be given to the recording here without
	// waiting for the segmenter to take them, so a slow or stalled segmenter does not hold up
	// the order. When the order has to keep its turn on the pump, it is ordered there so every
	// frame accepted before it has reached the recording before it is detached and its pipe
	// closed. A writer that stops first ends the recording itself. The recording is picked
	// inside the control: a start order queued behind this one makes another, which is not
	// this order's to wait for.
	rec := w.recordAhead(match)
	if rec == nil {
		w.control(
			func() { rec = w.detachRecording(match) },
			func() { rec = w.latest.Load() },
		)
	}
	if rec == nil || (match != nil && !match(rec)) {
		return nil, fmt.Errorf("%w: this channel is not being recorded", ErrNothingToRecord)
	}
	// Claim the outcome before waiting so a simultaneous stop order cannot also wait for and
	// return the same recording.
	if !rec.answered.CompareAndSwap(false, true) {
		return nil, fmt.Errorf("%w: this channel is not being recorded", ErrNothingToRecord)
	}
	<-rec.finished
	return rec.result, rec.err
}

// recordAhead ends the running recording without waiting for the segmenter: every accepted
// frame the pump has yet to deliver goes to the recording here and is marked recorded, leaving
// those frames for the segmenter alone. It returns nil when the order has to take its turn on
// the pump instead: the recording's ffmpeg is not running yet, or a control accepted before the
// order is still queued.
func (w *writer) recordAhead(match func(*recorder) bool) *recorder {
	w.mu.Lock()
	defer w.mu.Unlock()
	rec := w.rec
	if rec == nil || rec.cmd == nil || (match != nil && !match(rec)) {
		return nil
	}
	w.qmu.Lock()
	ahead := make([]*pendingFrame, 0, len(w.queue)+1)
	if w.inHand != nil {
		ahead = append(ahead, w.inHand)
	}
	for _, item := range w.queue {
		if item.ctl != nil {
			w.qmu.Unlock()
			return nil
		}
		ahead = append(ahead, item.frame)
	}
	w.qmu.Unlock()
	for _, f := range ahead {
		if f.recorded {
			continue
		}
		f.recorded = true
		w.record(f.heldFrame)
		// The pump may be waiting for mu meanwhile; that is not a stalled sink.
		w.noteProgress()
	}
	w.endRecording()
	return rec
}

// detachRecording ends the running recording if match takes it, and returns the latest one.
func (w *writer) detachRecording(match func(*recorder) bool) *recorder {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.rec != nil && (match == nil || match(w.rec)) {
		// Stopped inside the stream's first second: what was recorded is written out now, at the
		// best rate the frames so far give.
		if w.fps == 0 {
			if err := w.launch(rateOf(w.held)); err != nil {
				w.log.Warn("live writer", slog.String("camera", w.ident), slog.Any("err", err))
			}
		}
		w.endRecording()
	}
	return w.latest.Load()
}

// endRecording takes the running recording off the stream and finishes it off the caller's
// path; Close waits for it. Every recording ends here, whatever ended it. Called with w.mu held.
func (w *writer) endRecording() {
	rec := w.rec
	if rec == nil {
		return
	}
	w.rec = nil
	w.kept.Add(1)
	go func() {
		defer w.kept.Done()
		defer close(rec.finished)
		rec.result, rec.err = rec.finish(w.log, w.onRecorded)
	}()
}

// launch starts the recording's ffmpeg at the camera's frame rate.
func (rec *recorder) launch(ffmpeg, demuxer string, fps int, taken *atomic.Uint64) error {
	rec.fps = fps
	if err := os.MkdirAll(filepath.Dir(rec.path), 0o755); err != nil {
		return err
	}
	cmd := exec.Command(ffmpeg, append(inputArgs(demuxer, fps),
		// Fragmented: the file is playable as it is written and survives a process that
		// is killed, which a plain MP4 whose index is written last does not.
		"-movflags", "+frag_keyframe+empty_moov+default_base_moof",
		"-f", "mp4", rec.path,
	)...)
	in, err := startFed(cmd, rec.problems, taken)
	if err != nil {
		return err
	}
	rec.cmd, rec.in = cmd, in
	return nil
}

// finish closes the pipe and waits for ffmpeg to write the last fragment. It is worth
// waiting for: the alternative is handing a collector a file still being written. Only a file
// with something in it is handed over; a recording that left none answers why.
func (rec *recorder) finish(log *slog.Logger, done func(Recording)) (*Recording, error) {
	if rec.cmd == nil {
		return nil, errors.New("the recording failed: ffmpeg did not start")
	}
	_ = rec.in.Close()
	if err := reap(rec.cmd, recorderWait); err != nil {
		log.Warn("ffmpeg", slog.String("file", rec.path), slog.Any("err", err), slog.String("said", rec.problems.String()))
	}
	if rec.waiting {
		_ = os.Remove(rec.path)
		return nil, fmt.Errorf("%w: no key frame came while the channel was recorded", ErrNothingToRecord)
	}
	info, err := os.Stat(rec.path)
	if err != nil || info.Size() == 0 {
		log.Warn("the recording left no file", slog.String("file", rec.path), slog.Any("err", err))
		_ = os.Remove(rec.path)
		return nil, errors.New("the recording failed: ffmpeg wrote no file")
	}

	out := Recording{Ident: rec.ident, Channel: rec.channel, UTC: rec.utc, Path: rec.path, StartedAt: rec.started, EndedAt: time.Now().UTC(),
		SizeBytes: info.Size(), RequestID: rec.arm.RequestID, FootageAt: rec.arm.FootageAt}
	if rec.fps > 0 && rec.last >= rec.first {
		// The last frame lasts one frame's time, as the file plays it.
		out.FilmedMs = int64(rec.last-rec.first) + msPerSecond/int64(rec.fps)
	}
	if done != nil {
		done(out)
	}
	return &out, nil
}

// write feeds the recorder, once a key frame has come past.
func (rec *recorder) write(frame []byte, key bool, at uint64) error {
	if rec.waiting {
		if !key {
			return nil
		}
		rec.waiting = false
		rec.first = at
	}
	if at > rec.last {
		rec.last = at
	}
	return writeAnnexB(rec.in, frame)
}

// Streaming says whether this channel's camera has dialled the media server.
func (s *Server) Streaming(ident string, channel int) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.writers[chanKey(ident, channel)] != nil
}
