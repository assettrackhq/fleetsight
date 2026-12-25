// The media server: a camera pushes JT/T 1078 here after a 0x9101 and this cuts its own H.264
// into HLS segments without re-encoding. Audio is dropped on purpose; see the note on the writer.
package live

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/assettrackhq/jt808/stream"

	"github.com/assettrackhq/routly/gateway/internal/admit"
	"github.com/assettrackhq/routly/gateway/internal/meter"
)

type Options struct {
	// Addr is the port the 0x9101 message points a camera at.
	Addr string
	// Dir is where playlists and segments land: one directory per camera and channel.
	Dir    string
	FFmpeg string
	// Ident turns the twelve digits a media packet carries into the ident the rest of
	// the platform uses. The media header holds six BCD bytes and nothing longer fits.
	Ident func(sim string) string
	// Known says whether an ident is a camera this gateway serves, asked once per
	// connection. A stream from anyone else is read and dropped: no directory, no ffmpeg,
	// no meter, and the gate hangs up on it at PreAuthTimeout. Nil takes every stream.
	Known func(ident string) bool
	// MaxConns and MaxConnsPerIP cap the sockets open on the media port, in total and from
	// one remote address; zero is no cap. PreAuthTimeout is how long a socket may stay open
	// before its first packet names a known camera.
	MaxConns       int
	MaxConnsPerIP  int
	PreAuthTimeout time.Duration
	// Segment is how long one .ts file is. Shorter means less delay and more files.
	Segment time.Duration
	// Keep is how many segments stay in the playlist behind the live edge.
	Keep int
	// Recorded is called with the finished file when somebody presses record and then
	// stop — or when the camera hangs up while it is still recording. Without it a
	// recording is a file on this disk and nothing else.
	Recorded func(Recording)
	Logger   *slog.Logger
	// Meter counts what each camera's stream moves. Nil counts nothing.
	Meter *meter.Meter
	// Linger is how long a finished stream's files stay for the viewer's player to catch
	// up. Zero means a minute.
	Linger time.Duration
}

type Server struct {
	opts  Options
	log   *slog.Logger
	srv   *stream.Server
	conns *meter.Conns
	gate  *admit.Gate

	mu      sync.Mutex
	writers map[string]*writer
	// latest is each channel's newest writer, kept after its stream has ended so a stop order
	// still finds the recording that ended with it.
	latest map[string]*writer
	// senders is who each open connection turned out to be, decided at its first packet so
	// the frame path resolves no ident and asks no device table.
	senders map[*stream.Stream]sender
	// refused remembers the channels already complained about, and the connection the
	// complaint was about, so a camera sending a codec this deployment cannot cut does not
	// write a line per frame and the entry leaves with the connection.
	refused map[string]any
	// beforeRecordOrder lets the lock-ordering tests pause an order after it owns the writer
	// decision and before it changes that writer. It is nil outside those tests.
	beforeRecordOrder func()
	// pending remembers the channels somebody asked to keep before the camera
	// dialled: a record flag on the start command arrives before the stream it
	// applies to, so the first key frame is what acts on it.
	pending map[string]Arm
	// pendingFrom identifies the failed writer whose recording owns a pending arm.
	// An ordinary pre-stream arm is disarmed by a stop, but a failed writer still
	// has to answer with its own file result before this handover is forgotten.
	pendingFrom map[string]*writer
	// grabs are the one-shot waits for a channel's next key frame: a still off the card.
	grabs map[string]chan KeyFrame
	// cards are the channels told to play their card: the next stream on one keeps its whole
	// playlist, since the card arrives faster than it plays and a sliding window drops what
	// the viewer has not reached yet.
	cards  map[string]struct{}
	closed bool
	// kept counts every writer from the moment it enters s.writers until it is stopped, the
	// recordings being finished or handed to Options.Recorded, and the segmenters writing their
	// last playlist out. A writer is counted under mu, and what it starts is counted while it
	// still is, so Close, which empties the map under mu before it waits, misses none.
	kept sync.WaitGroup
}

// closeWait bounds how long Close waits for those recordings and segmenters: ffmpeg's own
// wait is ten seconds, and the rest is for Options.Recorded to store the file.
const closeWait = 30 * time.Second

// How long a stopped ffmpeg gets to write its last segment or fragment before it is killed.
const (
	segmenterWait = 5 * time.Second
	recorderWait  = 10 * time.Second
)

func New(o Options) *Server {
	if o.FFmpeg == "" {
		o.FFmpeg = "ffmpeg"
	}
	if o.Segment == 0 {
		o.Segment = time.Second
	}
	if o.Keep == 0 {
		o.Keep = 6
	}
	if o.Linger == 0 {
		o.Linger = time.Minute
	}
	if o.Logger == nil {
		o.Logger = slog.Default()
	}
	s := &Server{
		opts: o, log: o.Logger, conns: o.Meter.Conns(),
		gate:    admit.NewGate(o.PreAuthTimeout, o.MaxConns, o.MaxConnsPerIP, time.Now),
		writers: map[string]*writer{}, latest: map[string]*writer{}, senders: map[*stream.Stream]sender{},
		refused: map[string]any{}, pending: map[string]Arm{}, pendingFrom: map[string]*writer{}, cards: map[string]struct{}{},
	}
	s.srv = stream.New(stream.Config{
		Addr:    o.Addr,
		Logger:  o.Logger,
		OnOpen:  s.opened,
		OnFrame: s.frame,
		OnClose: s.ended,
	})
	return s
}

func (s *Server) Run() error {
	l, err := admit.Listen(s.opts.Addr)
	if err != nil {
		return err
	}
	return s.Serve(l)
}

// Serve is Run on a listener somebody else opened, which is how the tests get a port.
func (s *Server) Serve(l net.Listener) error { return s.srv.Serve(s.gate.Wrap(s.conns.Wrap(l))) }

// Close stops accepting cameras and ends every stream. A recording still running is finished
// and handed to Options.Recorded, and Close returns once every such hand-over has returned or
// closeWait has passed, whichever is first: call it before stopping whatever Recorded
// publishes to.
func (s *Server) Close() error {
	s.gate.Begin()
	err := s.srv.Close()
	if !s.gate.Shut(admit.ShutWait) {
		s.log.Warn("media connections still open after the listener closed", slog.Duration("waited", admit.ShutWait))
	}
	s.mu.Lock()
	s.closed = true
	writers := make([]*writer, 0, len(s.writers))
	for _, w := range s.writers {
		writers = append(writers, w)
	}
	s.writers = map[string]*writer{}
	s.pending = map[string]Arm{}
	s.pendingFrom = map[string]*writer{}
	s.mu.Unlock()
	// In parallel and under closeWait: a writer waits for its segmenter to take what is queued.
	for _, w := range writers {
		go func() {
			defer s.kept.Done()
			w.stop()
		}()
	}

	done := make(chan struct{})
	go func() { s.kept.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(closeWait):
		s.log.Warn("recordings or segmenters were still running when the media server closed")
	}
	return err
}

// sender is one media connection's camera, and whether this gateway serves it.
type sender struct {
	ident string
	known bool
}

func (s *Server) opened(st *stream.Stream) {
	ident := s.ident(st)
	known := s.opts.Known == nil || s.opts.Known(ident)
	s.mu.Lock()
	s.senders[st] = sender{ident: ident, known: known}
	s.mu.Unlock()
	if !known {
		// Debug: a scan of the port is one connection per probe, and each would be a line.
		s.log.Debug("media from a sender no camera session names; dropping it",
			slog.String("sim", st.SIM), slog.String("from", st.Remote))
		return
	}
	s.gate.Admit(st.Remote)
	s.conns.Name(st.Remote, ident)
	s.log.Info("camera streaming",
		slog.String("sim", st.SIM), slog.Int("channel", int(st.Channel)),
		slog.String("from", st.Remote))
}

func (s *Server) ident(st *stream.Stream) string {
	if s.opts.Ident != nil {
		return s.opts.Ident(st.SIM)
	}
	return st.SIM
}

func (s *Server) ended(st *stream.Stream, err error) {
	packets, bytes, frames := st.Counts()
	level := slog.LevelInfo
	s.mu.Lock()
	if !s.senders[st].known {
		level = slog.LevelDebug
	}
	s.mu.Unlock()
	s.log.Log(context.Background(), level, "stream ended",
		slog.String("sim", st.SIM), slog.Int("packets", packets),
		slog.Int64("bytes", bytes), slog.Int("frames", frames),
		slog.Duration("ran", time.Since(st.Started)), slog.Any("err", err))

	// One connection can carry several channels, and all of them end with it — but only
	// the ones this connection opened. A camera that reconnects while the old socket is
	// still being torn down must not have its new stream stopped by the old one's end.
	s.mu.Lock()
	delete(s.senders, st)
	for key, about := range s.refused {
		if about == st {
			delete(s.refused, key)
		}
	}
	var going []*writer
	for key, w := range s.writers {
		if w.owner == st {
			going = append(going, w)
			delete(s.writers, key)
			delete(s.refused, key)
		}
	}
	// A pending record survives the reconnect: the camera was asked to stream and
	// keep, and the keep still stands when it dials again.
	s.mu.Unlock()
	for _, w := range going {
		w.stop()
		s.kept.Done()
	}
}

func (s *Server) frame(st *stream.Stream, f *stream.Frame) {
	// Sound is not carried. Live audio from a cab is a works-council question before it
	// is an engineering one, and the codecs cameras use for it (G.711A, ADPCM, G.726)
	// all need transcoding, which is the one thing this path refuses to spend CPU on.
	if f.Type == stream.Audio {
		return
	}
	s.mu.Lock()
	from, named := s.senders[st]
	if s.closed || !named || !from.known {
		s.mu.Unlock()
		return
	}
	w, note := s.prepare(st, from.ident, int(f.Channel), f.Codec, f.Data, f.Key)
	s.mu.Unlock()
	s.logNote(note)
	if w != nil {
		_ = w.write(f.Data, f.Key, f.Timestamp)
	}
}

// push feeds one access unit through the channel's writer, from either a JT/T 1078
// stream or a protocol whose own media connection internal/live does not read. owner
// separates streams for the same channel, so a second connection cannot interleave.
func (s *Server) push(owner any, ident string, channel int, codec uint8, data []byte, keyFrame bool, at uint64) error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return errors.New("live: server closed")
	}
	w, note := s.prepare(owner, ident, channel, codec, data, keyFrame)
	s.mu.Unlock()
	s.logNote(note)
	if w != nil {
		_ = w.write(data, keyFrame, at)
	}
	return nil
}

// prepareNote is a refusal log prepare decided on under s.mu, logged after unlocking
// so a slow log sink cannot stall the frame path.
type prepareNote struct {
	level   slog.Level
	message string
	args    []any
}

func (s *Server) logNote(n *prepareNote) {
	if n == nil {
		return
	}
	s.log.Log(context.Background(), n.level, n.message, n.args...)
}

// prepare picks or starts the channel's writer under s.mu and returns nil when the
// frame must not be fed (before a key frame, or beside another connection's writer).
func (s *Server) prepare(owner any, ident string, channel int, codec uint8, data []byte, keyFrame bool) (*writer, *prepareNote) {
	key := chanKey(ident, channel)
	if keyFrame {
		s.handOver(key, data, codec)
	}
	w := s.writers[key]
	if w != nil && w.owner != owner {
		// Two connections for one camera and channel: a reconnect whose predecessor has
		// not been reaped yet, or a second operator watching the same cab. Both push the
		// same pictures, and interleaving them into one encoder makes a mess of both.
		_, complained := s.refused[key]
		s.refused[key] = owner
		if complained {
			return nil, nil
		}
		return nil, &prepareNote{
			level: slog.LevelInfo, message: "second stream for a channel already being written; ignoring it",
			args: []any{slog.String("camera", ident), slog.Int("channel", channel)},
		}
	}
	if w == nil {
		// A stream that starts on a P frame decodes to grey blocks until the next key
		// frame; waiting for one costs a second and shows a picture instead.
		if !keyFrame {
			return nil, nil
		}
		if _, ok := demuxerFor(codec); !ok {
			_, complained := s.refused[key]
			s.refused[key] = owner
			if complained {
				return nil, nil
			}
			return nil, &prepareNote{
				level: slog.LevelError, message: "live stream refused: unsupported codec",
				args: []any{slog.String("camera", ident), slog.Int("channel", channel), slog.Int("payloadType", int(codec))},
			}
		}
		w = s.start(owner, ident, uint8(channel), codec)
		if before := s.latest[key]; before != nil {
			// A camera that redials does not lose the answer about the recording it cut short.
			w.latest.Store(before.latest.Load())
		}
		s.writers[key], s.latest[key] = w, w
		s.kept.Add(1)
		// The start command carried record:true and the camera has now dialled: the
		// first key frame is what the intent was waiting for. It is set up under s.mu, so no
		// stop or pull check sees the channel between the two; a writer whose rate is not known
		// yet touches no disk, and the recording starts with the writer's first launch.
		if arm, armed := s.pending[key]; armed {
			delete(s.pending, key)
			if failed := s.pendingFrom[key]; failed != nil {
				arm.previous = failed.latest.Load()
			}
			delete(s.pendingFrom, key)
			if _, err := w.beginRecording(s.opts.recordDir(), ident, channel, arm); err != nil {
				s.log.Warn("pending recording did not start",
					slog.String("camera", ident), slog.Int("channel", channel), slog.Any("err", err))
			}
		}
	}
	return w, nil
}

// errWriterStopped is what a write against a stopping writer answers; the frame is gone
// and the writer's own teardown removes it from the server.
var errWriterStopped = errors.New("stream closed")

// writerFailed disconnects a broken live segmenter from the channel, whose next keyed stream
// inherits the recording. The failed writer is still current under s.mu until its file is closed.
func (s *Server) writerFailed(key, ident string, w *writer, err error) {
	s.log.Warn("live write", slog.String("camera", ident), slog.Any("err", err))
	s.mu.Lock()
	if s.writers[key] == w {
		delete(s.writers, key)
		delete(s.refused, key)
		w.mu.Lock()
		w.liveFailed = true
		if w.rec != nil {
			rec, arm := w.rec, w.rec.arm
			// The next stream is later footage of the same pull, not its first part
			// again. Only the first live failure establishes the camera-clock origin.
			// If a queued key publishes later, the next recorder reads it off its own
			// goroutine instead, without holding a live or writer lock.
			if !arm.continued && rec.keyed.Load() {
				arm.first = rec.origin.Load()
				arm.continued = true
			}
			s.pending[key], s.pendingFrom[key] = arm, w
		}
		w.endRecording()
		w.mu.Unlock()
		w.seg.close()
		s.kept.Add(1)
		go w.retireLive(w.seg.cmd)
		s.kept.Done()
	}
	s.mu.Unlock()
}

// demuxerFor turns the payload type in the packet into the raw stream ffmpeg is about
// to read. The standard's table 12 numbers H.264 98 and H.265 99; AVS and SVAC exist on
// paper and on no camera we can buy, so they are refused rather than guessed at.
func demuxerFor(codec uint8) (string, bool) {
	switch codec {
	case stream.CodecH264:
		return "h264", true
	case stream.CodecH265:
		return "hevc", true
	default:
		return "", false
	}
}

// start makes the writer for one channel, under s.mu: it touches no disk and runs nothing.
func (s *Server) start(owner any, ident string, channel uint8, codec uint8) *writer {
	dir := filepath.Join(s.opts.Dir, safe(ident), strconv.Itoa(int(channel)))
	demuxer, _ := demuxerFor(codec)
	key := chanKey(ident, int(channel))
	keep, flags := strconv.Itoa(s.opts.Keep), "delete_segments+independent_segments+omit_endlist+temp_file"
	if _, card := s.cards[key]; card {
		delete(s.cards, key)
		keep, flags = "0", "independent_segments+omit_endlist+temp_file"
	}
	var out []string
	if demuxer == "hevc" {
		// hvc1, not ffmpeg's default hev1: Safari and Chrome's MediaSource only take this tag.
		out = append(out, "-tag:v", "hvc1")
	}
	out = append(out,
		"-f", "hls",
		// fMP4, not MPEG-TS: hls.js plays H.265 only from fMP4, and H.264 plays from either,
		// so one format serves both codecs in every browser that can decode them.
		"-hls_segment_type", "fmp4",
		"-hls_fmp4_init_filename", "init.mp4",
		"-hls_time", strconv.Itoa(int(s.opts.Segment.Seconds())),
		"-hls_list_size", keep,
		"-hls_flags", flags,
		"-hls_segment_filename", filepath.Join(dir, "seg-%05d.m4s"),
		filepath.Join(dir, "index.m3u8"),
	)
	w := &writer{
		owner: owner, utc: owner == feedWriter, dir: dir, log: s.log, problems: &tail{}, out: out,
		seg:    newSink(s.log.With(slog.String("camera", ident), slog.Int("channel", int(channel)), slog.String("sink", "segmenter"))),
		ffmpeg: s.opts.FFmpeg, demuxer: demuxer, onRecorded: s.recorded, kept: &s.kept,
		linger: s.opts.Linger, ident: ident, channel: int(channel),
	}
	w.replaced = func() bool {
		s.mu.Lock()
		defer s.mu.Unlock()
		now := s.writers[key]
		return now != nil && now != w
	}
	w.onError = func(err error) { s.writerFailed(key, ident, w, err) }
	return w
}

// writer is one channel's stream: the camera's frames in, out to the segmenter and to the
// recording if there is one.
type writer struct {
	// owner is the connection whose frames it carries, so the end of a different
	// connection cannot close it.
	owner any
	// utc marks recordings of frames already converted to UTC by their protocol listener.
	utc      bool
	dir      string
	log      *slog.Logger
	problems *tail
	// What a second ffmpeg would need to keep this channel, if anybody presses record.
	ffmpeg     string
	demuxer    string
	onRecorded func(Recording)
	kept       *sync.WaitGroup
	linger     time.Duration
	// replaced says whether a newer stream for the same camera and channel now writes
	// into dir: a camera that redials within the linger must not lose its new files.
	replaced func() bool
	// out is what the segmenting ffmpeg writes, kept until the frame rate is known.
	out     []string
	ident   string
	channel int
	// onError reports a segmenter that failed to the server that owns the writer.
	onError func(error)
	seg     *sink

	// mu guards the fields below. The camera's reader and every order take it, so it is never
	// held while a process starts, a pipe is written or a queue is waited for.
	mu         sync.Mutex
	done       bool
	liveFailed bool
	rec        *recorder
	// ended are the recordings taken off this stream whose queues may still be going out.
	ended []*recorder
	// latest is the recording a stop order is about when rec is nil: the last one begun here, or
	// on the channel's writer before this one.
	latest atomic.Pointer[recorder]
	// fps is the camera's frame rate, read off its own clock; 0 until enough frames came.
	// Until then the frames wait in the sinks' queues and no ffmpeg runs.
	fps      int
	stopOnce sync.Once
}

// A raw H.264/H.265 pipe carries no timestamps, so ffmpeg needs a frame rate. Arrival time
// is not one: a modem delivers frames in bursts, and playback from the card arrives faster
// than it was filmed. The camera stamps every frame with its own clock, so the spacing of
// the first second of frames is the rate the file is written at.
const (
	rateWindowMs = msPerSecond
	rateMostHeld = 50
	fallbackFPS  = 25
	// mostFPS is past any rate a dashcam films at, so a higher reading is a broken stamp.
	mostFPS = 60
)

// msPerSecond is the unit a camera stamps its frames in.
const msPerSecond = 1000

// rateSampled says whether the first frames of a stream are enough to read its rate from.
func rateSampled(held []heldFrame) bool {
	if len(held) == 0 {
		return false
	}
	first, last := held[0].at, held[len(held)-1].at
	return len(held) >= rateMostHeld || (last >= first && last-first >= rateWindowMs)
}

// rateOf is the frames per second the camera's own stamps say, or the fallback when the
// stamps are missing or say something no camera films at.
func rateOf(held []heldFrame) int {
	if len(held) < 2 {
		return fallbackFPS
	}
	first, last := held[0].at, held[len(held)-1].at
	if last <= first {
		return fallbackFPS
	}
	fps := int(float64(len(held)-1)*msPerSecond/float64(last-first) + 0.5)
	if fps < 1 || fps > mostFPS {
		return fallbackFPS
	}
	return fps
}

// inputArgs reads the raw stream at the camera's rate instead of the time it arrived.
func inputArgs(demuxer string, fps int) []string {
	rate := strconv.Itoa(fps)
	return []string{
		"-hide_banner", "-loglevel", "error", "-nostdin",
		"-f", demuxer, "-framerate", rate, "-i", "pipe:0",
		"-an", "-c:v", "copy",
		// A raw stream whose SPS has no VUI timing makes ffmpeg follow -framerate for a few
		// seconds and then advance each frame by a microsecond, so every later HLS segment
		// lasts about nothing. Its frame count at the camera's rate is where -framerate meant
		// each frame to sit: N is the packet number and TB the stream timebase. A raw stream
		// with B-frames also reaches the muxer with no presentation time, and the HLS muxer
		// then never cuts a segment; stamping decode time lets it cut, and without B-frames
		// the two are already equal and the output is byte for byte the same.
		// note: presentation time is still decode order, so B-frames show in the browser a
		// jerk every few frames; the cure is the camera's stamps as presentation time, sent
		// in a container.
		"-bsf:v", "setts=pts=N/(" + rate + "*TB):dts=N/(" + rate + "*TB)",
	}
}

// write gives a frame to the segmenter and to the recording. A full queue holds the caller for
// at most queueWait, which both share.
func (w *writer) write(frame []byte, key bool, at uint64) error {
	w.mu.Lock()
	done, rec, sampling := w.done, w.rec, w.fps == 0
	w.mu.Unlock()
	if done {
		return errWriterStopped
	}
	// The joiner reuses its buffer, so a frame that waits is a copy.
	f := heldFrame{data: bytes.Clone(frame), key: key, at: at}
	deadline := time.Now().Add(queueWait)
	if rec != nil {
		rec.offer(f, deadline)
	}
	w.seg.offer(f, deadline)
	if sampling {
		w.mu.Lock()
		if fps, sampled := w.seg.rate(); sampled && w.fps == 0 {
			w.launch(fps)
		}
		w.mu.Unlock()
	}
	return nil
}

// launch lets the segmenter, and a recording somebody already asked for, start on the frames
// that waited for the rate. Called with w.mu held.
func (w *writer) launch(fps int) {
	w.fps = fps
	fresh := !w.done
	go w.segment(fps, fresh)
	if w.rec != nil {
		go w.keep(w.rec, fps)
	}
}

// segment runs the segmenter's sink. fresh is false for a writer launched by its own stop.
func (w *writer) segment(fps int, fresh bool) {
	err := w.seg.run(func() (*exec.Cmd, pipe, error) {
		// Yesterday's segments are not this session's; the playlist starts empty. A writer launched
		// by its own stop may share dir with the stream that replaced it, and leaves it alone.
		if fresh {
			_ = os.RemoveAll(w.dir)
		}
		if err := os.MkdirAll(w.dir, 0o755); err != nil {
			return nil, pipe{}, err
		}
		cmd := exec.Command(w.ffmpeg, append(inputArgs(w.demuxer, fps), w.out...)...)
		in, err := startFed(cmd, w.problems, &w.seg.taken)
		if err != nil {
			return nil, pipe{}, err
		}
		w.log.Info("live stream open", slog.String("camera", w.ident), slog.Int("channel", w.channel),
			slog.String("codec", w.demuxer), slog.Int("fps", fps), slog.String("dir", w.dir))
		return cmd, in, nil
	}, func(in io.Writer, f heldFrame) error { return writeAnnexB(in, f.data) })
	if err == nil {
		return
	}
	w.mu.Lock()
	stopping := w.done
	w.mu.Unlock()
	if stopping {
		w.log.Warn("live writer", slog.String("camera", w.ident), slog.Any("err", err))
		return
	}
	w.onError(err)
}

func (w *writer) stop() {
	w.stopOnce.Do(w.shutdown)
}

// retireLive closes the failed segmenter and eventually removes its playlist. Nobody feeding
// the surviving camera has to wait behind ffmpeg, and neither this nor a later duplicate live
// error ends the recording belonging to the next keyed writer.
func (w *writer) retireLive(cmd *exec.Cmd) {
	w.seg.drain()
	if cmd != nil {
		if err := reap(cmd, segmenterWait); err != nil {
			w.log.Warn("ffmpeg", slog.String("dir", w.dir), slog.String("said", w.problems.String()))
		}
	}
	w.kept.Done()
	go func() {
		// The viewer's player is still a few segments behind the live edge; the files
		// outlive the camera by a minute so the tail of the session can finish.
		time.Sleep(w.linger)
		if !w.replaced() {
			_ = os.RemoveAll(w.dir)
		}
	}()
}

// shutdown ends the recording and the segmenter's queue at once, and returns when the segmenter
// has taken its frames or has stalled. The recording is finished on its own; Close waits for it.
func (w *writer) shutdown() {
	w.mu.Lock()
	w.done = true
	if w.liveFailed {
		w.mu.Unlock()
		return
	}
	// A stream that ended inside its first second still leaves what it sent.
	if w.fps == 0 {
		fps, _ := w.seg.rate()
		w.launch(fps)
	}
	// A camera that hangs up while it is being recorded still leaves a recording: the
	// person pressed the button, and what they get is the part that happened.
	w.endRecording()
	w.mu.Unlock()
	w.seg.close()
	w.seg.drain()

	// Close waits for the segmenter to exit, so nothing writes into dir once it returns.
	cmd := w.seg.cmd
	if cmd != nil {
		w.kept.Add(1)
	}
	go func() {
		// ffmpeg finishes the segment it is on and writes the playlist out; a process
		// that will not go gets one kill rather than a stuck goroutine.
		if cmd != nil {
			if err := reap(cmd, segmenterWait); err != nil {
				w.log.Warn("ffmpeg", slog.String("dir", w.dir), slog.Any("err", err), slog.String("said", w.problems.String()))
			}
			w.kept.Done()
		}
		// The viewer's player is still a few segments behind the live edge; the files
		// outlive the camera by a minute so the tail of the session can finish.
		time.Sleep(w.linger)
		if !w.replaced() {
			_ = os.RemoveAll(w.dir)
		}
	}()
}

// safe keeps an ident that came off the wire from naming a directory of its choosing.
func safe(ident string) string {
	clean := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r == '-' || r == '_' {
			return r
		}
		return -1
	}, ident)
	if clean == "" {
		return "unknown"
	}
	return clean
}

// chanKey names one camera channel in the server's maps.
func chanKey(ident string, channel int) string { return ident + "/" + strconv.Itoa(channel) }

// CardAsked says a card playback was ordered on the channel and its stream has not come yet.
func (s *Server) CardAsked(ident string, channel int) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, asked := s.cards[chanKey(ident, channel)]
	return asked
}

// PlayingCard says the channel's next stream is its card played back (on) or live (off).
func (s *Server) PlayingCard(ident string, channel int, on bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := chanKey(ident, channel)
	if on {
		s.cards[key] = struct{}{}
	} else {
		delete(s.cards, key)
	}
}
