// Keeping a live session: one fragmented MP4 written from the frames already on their way to HLS.
// Not the segments — an hour of one-second .ts files is 3600 objects and a bill made of requests.
package live

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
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
	// FootageAt is the part's own camera-clock time on a card pull; FootageFrom is
	// the request's original camera-clock origin. The difference survives the
	// server's lookup of the request's UTC origin.
	FootageAt   time.Time
	FootageFrom time.Time
	Path        string
	StartedAt   time.Time
	EndedAt     time.Time
	SizeBytes   int64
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
	delete(s.pendingFrom, key)
}

// Arm is what a recording armed before the camera dials will be: a plain one, or the
// answer to a card pull.
type Arm struct {
	RequestID string
	FootageAt time.Time
	// first is the failed recording's first camera timestamp. It belongs only to a continuation.
	// A queued key may publish after the live failure; the next recording completes it.
	previous  *recorder
	first     uint64
	continued bool
}

// ArmPull arms a recording that answers a card pull played back over the media server.
func (s *Server) ArmPull(ident string, channel int, arm Arm) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := chanKey(ident, channel)
	s.pending[key] = arm
	delete(s.pendingFrom, key)
}

// DisarmRecord drops the intent: stopping the stream before it opened. A card pull's intent
// stays: a live viewer leaving is not the pull being called off.
func (s *Server) DisarmRecord(ident string, channel int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := chanKey(ident, channel)
	if s.pending[key].RequestID == "" {
		delete(s.pending, key)
		delete(s.pendingFrom, key)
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
		delete(s.pendingFrom, key)
	}
	w := s.latest[key]
	s.mu.Unlock()
	if w != nil {
		_, _ = w.stopRecordingOf(requestID)
	}
}

// Record starts or stops keeping this channel. It is a button rather than a setting on
// purpose: a stream nobody asked to keep costs a segment's disk for six seconds and then
// nothing, and one that is kept costs storage for as long as the client's retention says.
// ErrNothingToRecord is a record order with nothing under it: no stream on the channel, or a
// stop for a channel nobody is recording. Any other error from Record is a fault.
var ErrNothingToRecord = errors.New("nothing to record")

// ErrStillWriting answers a stop order that was carried out while the file is not finished yet:
// it is handed over once it is, and a later stop order may still ask what became of it.
var ErrStillWriting = errors.New("the recording has stopped and its file is still being written")

// stopAnswer bounds how long a stop order waits for the file. The server gives up on the gateway
// after ten seconds by default, and what it is told has to reach it before that.
const stopAnswer = 8 * time.Second

func (s *Server) Record(ident string, channel int, on bool) (*Recording, error) {
	key := chanKey(ident, channel)
	s.mu.Lock()
	w := s.writers[key]
	awaitStream := false
	if s.beforeRecordOrder != nil {
		s.beforeRecordOrder()
	}
	if w != nil && on {
		rec, err := w.beginRecording(s.opts.recordDir(), ident, channel, Arm{})
		if !errors.Is(err, ErrNothingToRecord) {
			s.mu.Unlock()
			return nil, recordingStarted(rec, err)
		}
		w = nil
		awaitStream = true
	}
	if w != nil && !on {
		w.mu.Lock()
		failed := w.liveFailed
		w.mu.Unlock()
		if failed {
			w = nil
		}
	}
	arm, armed := s.pending[key]
	carried := s.pendingFrom[key]
	if w == nil && on {
		if !awaitStream {
			s.mu.Unlock()
			return nil, fmt.Errorf("%w: no live stream for %s channel %d", ErrNothingToRecord, ident, channel)
		}
		// A failed writer cannot accept a recorder. The start belongs to the next
		// keyed stream instead, just as one left waiting by writerFailed does.
		if !armed {
			s.pending[key] = Arm{}
		}
		s.mu.Unlock()
		return nil, nil
	}
	if w == nil && !on {
		// The stream has ended, and its recording may still be on its way to a file.
		w = s.latest[key]
	}
	if !on && armed && carried == nil && (w == nil || writerPendingArm(w)) {
		// A stop cancels an arm that no recorder has accepted yet, even as its stream
		// opens. A failure-carried arm instead keeps its failed writer's file outcome.
		if arm.RequestID == "" {
			delete(s.pending, key)
		}
		s.mu.Unlock()
		return nil, nil
	}
	if w == nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("%w: no live stream for %s channel %d", ErrNothingToRecord, ident, channel)
	}
	// Claim the outcome and any pending arm in one ownership decision. writerFailed
	// cannot inherit a recording this order stopped, or discard this order's start.
	// Only the recording's own result is waited for after the server lock is released.
	rec, err := w.takeRecording(nil)
	if err == nil {
		if s.pending[key].RequestID == "" {
			delete(s.pending, key)
		}
		delete(s.pendingFrom, key)
	}
	s.mu.Unlock()
	return w.answerRecording(rec, err)
}

// An installed writer with no recorder still has only an armed intent to cancel.
func writerPendingArm(w *writer) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.rec == nil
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
	*sink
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
	// first and its availability cross from the recorder to the live-failure path.
	// origin is the current recording's cumulative camera-clock baseline. The
	// recorder owns last.
	first  atomic.Uint64
	origin atomic.Uint64
	keyed  atomic.Bool
	last   uint64
	fps    int
	// The scheduling tests hold the first key without holding a live or writer lock.
	beforeFirstKey func()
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

// startRecording keeps the frames that arrive from here on. Once the frame rate is known it
// answers whether ffmpeg started; before that the recording waits with the stream.
func (w *writer) startRecording(dir, ident string, channel int, arm Arm) error {
	return recordingStarted(w.beginRecording(dir, ident, channel, arm))
}

func recordingStarted(rec *recorder, err error) error {
	if err != nil || rec == nil {
		return err
	}
	<-rec.launched
	if rec.launchErr != nil {
		// The person is told here, so the next stop order has nothing to be told.
		rec.answered.Store(true)
	}
	return rec.launchErr
}

// beginRecording puts a recording on the stream, and returns it when its ffmpeg is starting now.
func (w *writer) beginRecording(dir, ident string, channel int, arm Arm) (*recorder, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.done || w.liveFailed {
		return nil, fmt.Errorf("%w: the stream has ended", ErrNothingToRecord)
	}
	if w.rec != nil {
		return nil, nil // Pressing record twice is one recording, not two.
	}
	if len(w.draining()) >= mostDraining {
		return nil, errors.New("the recordings before this one are still being written")
	}
	started := time.Now().UTC()
	path := filepath.Join(dir, fmt.Sprintf("%s-%d-%s.mp4", safe(ident), channel, started.Format("20060102T150405.000000000Z")))
	log := w.log.With(slog.String("camera", ident), slog.Int("channel", channel), slog.String("sink", "recording"))
	rec := &recorder{sink: newSink(log), path: path, ident: ident, channel: channel, utc: w.utc, started: started, problems: &tail{}, waiting: true, arm: arm, finished: make(chan struct{})}
	rec.origin.Store(arm.first)
	w.rec = rec
	w.latest.Store(rec)
	w.log.Info("recording a live session", slog.String("camera", ident), slog.Int("channel", channel), slog.String("file", path))
	if w.fps == 0 {
		return nil, nil
	}
	go w.keep(rec, w.fps)
	return rec, nil
}

// keep runs the recording's sink, and ends a recording whose ffmpeg does not start or take it.
func (w *writer) keep(rec *recorder, fps int) {
	err := rec.run(func() (*exec.Cmd, pipe, error) { return rec.launch(w.ffmpeg, w.demuxer, fps) }, rec.write)
	if err == nil {
		return
	}
	w.log.Warn("recording stopped writing", slog.String("file", rec.path), slog.Any("err", err))
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.rec == rec {
		w.endRecording()
	}
}

// mostDraining is how many stopped recordings of a stream may still hold frames when a new one
// begins. It bounds the stream's memory, and two let a person pause and resume behind a slow disk.
const mostDraining = 2

// draining forgets the stopped recordings whose queue is empty and returns the others. Called
// with w.mu held.
func (w *writer) draining() []*recorder {
	w.ended = slices.DeleteFunc(w.ended, func(rec *recorder) bool { return rec.drained() })
	return w.ended
}

func (w *writer) stopRecording() (*Recording, error) {
	return w.answerRecording(w.takeRecording(nil))
}

// stopRecordingOf finishes only the recording that answers requestID.
func (w *writer) stopRecordingOf(requestID string) (*Recording, error) {
	return w.answerRecording(w.takeRecording(func(rec *recorder) bool { return rec.arm.RequestID == requestID }))
}

// takeRecording claims the recording a stop order is about without waiting for its file.
// Only one order can claim an outcome; the next press of stop has nothing under it.
func (w *writer) takeRecording(match func(*recorder) bool) (*recorder, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.rec != nil && (match == nil || match(w.rec)) {
		// Stopped inside the stream's first second: what was recorded is written out now, at the
		// best rate the frames so far give.
		if w.fps == 0 {
			fps, _ := w.seg.rate()
			w.launch(fps)
		}
		w.endRecording()
	}
	rec := w.latest.Load()
	if rec == nil || (match != nil && !match(rec)) || !rec.answered.CompareAndSwap(false, true) {
		return nil, fmt.Errorf("%w: this channel is not being recorded", ErrNothingToRecord)
	}
	return rec, nil
}

// answerRecording waits for the recording's own ffmpeg alone, for at most stopAnswer. Past
// that the order gives the claim back and answers ErrStillWriting: the file is handed over
// when it is finished, and a later stop order may still ask what became of it.
func (w *writer) answerRecording(rec *recorder, err error) (*Recording, error) {
	if err != nil {
		return nil, err
	}
	select {
	case <-rec.finished:
		return rec.result, rec.err
	case <-time.After(stopAnswer):
		rec.answered.Store(false)
		return nil, ErrStillWriting
	}
}

// endRecording takes the running recording off the stream and finishes it off the caller's
// path; Close waits for it. Every recording ends here, whatever ended it. Called with w.mu held.
func (w *writer) endRecording() {
	rec := w.rec
	if rec == nil {
		return
	}
	w.rec, w.ended = nil, append(w.draining(), rec)
	rec.close()
	w.kept.Add(1)
	go func() {
		defer w.kept.Done()
		defer close(rec.finished)
		// Nobody is held up by this wait, so a slow ffmpeg gets all of feedWait for each frame.
		<-rec.done
		rec.result, rec.err = rec.finish(w.log, w.onRecorded)
	}()
}

// launch starts the recording's ffmpeg at the camera's frame rate.
func (rec *recorder) launch(ffmpeg, demuxer string, fps int) (*exec.Cmd, pipe, error) {
	rec.fps = fps
	if err := os.MkdirAll(filepath.Dir(rec.path), 0o755); err != nil {
		return nil, pipe{}, err
	}
	cmd := exec.Command(ffmpeg, append(inputArgs(demuxer, fps),
		// Fragmented: the file is playable as it is written and survives a process that
		// is killed, which a plain MP4 whose index is written last does not.
		"-movflags", "+frag_keyframe+empty_moov+default_base_moof",
		"-f", "mp4", rec.path,
	)...)
	in, err := startFed(cmd, rec.problems, &rec.taken)
	return cmd, in, err
}

// finish waits for ffmpeg, whose pipe is closed, to write the last fragment. It is worth
// waiting for: the alternative is handing a collector a file still being written. Only a file
// with something in it is handed over; a recording that left none answers why.
func (rec *recorder) finish(log *slog.Logger, done func(Recording)) (*Recording, error) {
	if rec.cmd == nil {
		return nil, errors.New("the recording failed: ffmpeg did not start")
	}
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

	first := rec.first.Load()
	footageAt := rec.arm.FootageAt
	// The first part's baseline is its own first key, while a continuation's
	// belongs to the request's first part. Older non-continuous recordings carry
	// no offset, including ordinary live replacements.
	if rec.arm.RequestID != "" && first >= rec.origin.Load() {
		footageAt = footageAt.Add(time.Duration(first-rec.origin.Load()) * time.Millisecond)
	}
	out := Recording{Ident: rec.ident, Channel: rec.channel, UTC: rec.utc, Path: rec.path, StartedAt: rec.started, EndedAt: time.Now().UTC(),
		SizeBytes: info.Size(), RequestID: rec.arm.RequestID, FootageAt: footageAt, FootageFrom: rec.arm.FootageAt}
	if rec.fps > 0 && rec.last >= first {
		// The last frame lasts one frame's time, as the file plays it.
		out.FilmedMs = int64(rec.last-first) + msPerSecond/int64(rec.fps)
	}
	if done != nil {
		done(out)
	}
	return &out, nil
}

// write feeds the recorder, once a key frame has come past.
func (rec *recorder) write(in io.Writer, f heldFrame) error {
	if rec.waiting {
		if !f.key {
			return nil
		}
		if rec.beforeFirstKey != nil {
			rec.beforeFirstKey()
		}
		if rec.arm.RequestID != "" {
			if previous := rec.arm.previous; previous != nil {
				<-previous.finished
				if previous.keyed.Load() {
					rec.origin.Store(previous.origin.Load())
				} else if !rec.arm.continued {
					// Only an empty initial part lets its successor establish a
					// baseline. An empty continuation still inherits the first origin.
					rec.origin.Store(f.at)
				}
			} else if !rec.arm.continued {
				// A first part starts at the requested footage position; its first
				// camera stamp belongs to the next continuation's offset calculation.
				rec.origin.Store(f.at)
			}
		}
		rec.waiting = false
		rec.first.Store(f.at)
		rec.keyed.Store(true)
	}
	if f.at > rec.last {
		rec.last = f.at
	}
	return writeAnnexB(in, f.data)
}

// Streaming says whether this channel's camera has dialled the media server.
func (s *Server) Streaming(ident string, channel int) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.writers[chanKey(ident, channel)] != nil
}
