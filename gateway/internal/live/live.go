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
	// pending remembers the channels somebody asked to keep before the camera
	// dialled: a record flag on the start command arrives before the stream it
	// applies to, so the first key frame is what acts on it.
	pending map[string]Arm
	// grabs are the one-shot waits for a channel's next key frame: a still off the card.
	grabs map[string]chan KeyFrame
	// cards are the channels told to play their card: the next stream on one keeps its whole
	// playlist, since the card arrives faster than it plays and a sliding window drops what
	// the viewer has not reached yet.
	cards  map[string]struct{}
	closed bool
	// kept counts the recordings being finished or handed to Options.Recorded, the segmenters
	// writing their last playlist out, and the writers being stopped that may start either. Every writer leaves s.writers with its count taken
	// under mu, so Close, which empties the map under mu before it waits, misses none.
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
		refused: map[string]any{}, pending: map[string]Arm{}, cards: map[string]struct{}{},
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
	s.kept.Add(len(writers))
	s.mu.Unlock()
	// In parallel and under closeWait: a writer stuck behind a full disk takes feedWait to let go.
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
	s.kept.Add(len(going))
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
		s.write(w, from.ident, int(f.Channel), f.Data, f.Key, f.Timestamp)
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
		s.write(w, ident, channel, data, keyFrame, at)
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
		// The start command carried record:true and the camera has now dialled: the
		// first key frame is what the intent was waiting for. It is set up under s.mu, so no
		// stop or pull check sees the channel between the two; a writer whose rate is not known
		// yet touches no disk, and the recording starts with the writer's first launch.
		if arm, armed := s.pending[key]; armed {
			delete(s.pending, key)
			if err := w.startRecording(s.opts.recordDir(), ident, channel, arm); err != nil {
				s.log.Warn("pending recording did not start",
					slog.String("camera", ident), slog.Int("channel", channel), slog.Any("err", err))
			}
		}
	}
	return w, nil
}

// write queues a frame on a writer returned by prepare. A stalled ffmpeg holds the caller
// for at most queueWait once the queue fills, rather than for the pipe write's feedWait.
func (s *Server) write(w *writer, ident string, channel int, data []byte, keyFrame bool, at uint64) {
	key := chanKey(ident, channel)
	// A writer that is already stopping is being torn down by whoever stopped it or by
	// the pump; waiting on it here would put the reader behind shutdown.
	if err := w.write(data, keyFrame, at); err != nil && !errors.Is(err, errWriterStopped) {
		s.writerFailed(key, ident, w, err)
	}
}

// errWriterStopped is what a write against a stopping writer answers; the frame is gone
// and the writer's own teardown removes it from the server.
var errWriterStopped = errors.New("stream closed")

// writerFailed removes a broken writer from the server's maps and stops it.
func (s *Server) writerFailed(key, ident string, w *writer, err error) {
	s.log.Warn("live write", slog.String("camera", ident), slog.Any("err", err))
	s.mu.Lock()
	held := s.writers[key] == w
	if held {
		delete(s.writers, key)
		delete(s.refused, key)
		s.kept.Add(1)
	}
	s.mu.Unlock()
	if held {
		w.stop()
		s.kept.Done()
	}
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

// writer is one ffmpeg process: frames in, segments out.
type writer struct {
	// owner is the connection whose frames it carries, so the end of a different
	// connection cannot close it.
	owner any
	// utc marks recordings of frames already converted to UTC by their protocol listener.
	utc      bool
	in       pipe
	cmd      *exec.Cmd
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
	// onError reports a failed launch or pipe write to the server that owns the writer.
	onError func(error)

	mu   sync.Mutex
	done bool
	rec  *recorder
	// latest is the recording a stop order is about when rec is nil: the last one begun here, or
	// on the channel's writer before this one.
	latest atomic.Pointer[recorder]
	// fps is the camera's frame rate, read off its own clock; 0 until enough frames came.
	// Until then the frames wait in held and no ffmpeg runs.
	fps  int
	held []heldFrame
	// recFrom is the first held frame the recording asked for: the ones before it came
	// before anybody pressed record.
	recFrom int

	// qmu guards queue state, delivery progress and the stopped flag: the protocol reader
	// takes only this lock, so a pipe write under mu cannot hold up the camera connection. The pump goroutine
	// drains the queue and does every write into ffmpeg; recording controls run on it after
	// the frames already queued, except a stop that finishes the recording ahead.
	qmu   sync.Mutex
	cond  *sync.Cond
	queue []queued
	// inHand is the frame the pump took off the queue and has not begun to deliver.
	inHand    *pendingFrame
	frames    int
	progress  uint64
	stopped   bool
	needKey   bool
	dropped   int64
	dropLogAt time.Time
	pumpDone  chan struct{}
	stopOnce  sync.Once
	// segFile and recFile are the pipe ends interrupt closes when stop cannot wait for
	// the queue to drain.
	segFile atomic.Pointer[os.File]
	recFile atomic.Pointer[os.File]
	// taken counts what either ffmpeg took of the frames, for stop to tell slow from stalled.
	taken atomic.Uint64
}

type heldFrame struct {
	data []byte
	key  bool
	at   uint64
}

// pendingFrame is an accepted frame on its way to the segmenter. recorded says the recording
// has it already, or must not have it; it is guarded by the writer's mu.
type pendingFrame struct {
	heldFrame
	recorded bool
}

// queued is either one frame for the pump to deliver or a control operation that runs
// in the same order the frames were accepted.
type queued struct {
	frame *pendingFrame
	ctl   *writerCtl
}

// writerCtl is a recording control waiting its turn on the pump: run when the frames
// accepted before it are done, onStop when the writer stops before reaching it.
type writerCtl struct {
	run    func()
	onStop func()
	done   chan struct{}
}

// queueBound is how many frames may wait for the segmenter or recorder. A full queue
// gives a healthy pump time to deliver a frame; only a pump that makes no progress drops
// frames, protecting the gateway from a stalled sink while memory stays bounded.
const queueBound = 64

// queueWait is how long a full queue lets the pump make progress before the reader drops
// a frame. Starting ffmpeg or feeding its held backlog can take longer than ordinary
// delivery on a loaded host; one second permits that without waiting out a stalled pipe.
const queueWait = time.Second

// dropLogEvery limits the drop warning to one line per interval with the count since the
// last one: a stalled sink would otherwise write a line for every frame the camera sends.
const dropLogEvery = 5 * time.Second

// stopDrain is how often stop checks that ffmpeg still takes the queued frames, piece by piece. A check that finds
// no progress since the last one closes the pipes, so a stalled sink holds stop for less than
// two of these. It is as long as queueWait, since ffmpeg may still be starting.
const stopDrain = queueWait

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

// launch starts the segmenting ffmpeg, and a recording somebody already asked for, at the
// rate now known, then hands the frames that waited for them on: the recording takes its
// share directly and the pump feeds the segmenter in order. Called with w.mu held.
func (w *writer) launch(fps int) error {
	w.fps = fps
	// Yesterday's segments are not this session's; the playlist starts empty. A writer launched
	// by its own stop may share dir with the stream that replaced it, and leaves it alone.
	if !w.done {
		_ = os.RemoveAll(w.dir)
	}
	if err := os.MkdirAll(w.dir, 0o755); err != nil {
		return err
	}
	cmd := exec.Command(w.ffmpeg, append(inputArgs(w.demuxer, fps), w.out...)...)
	in, err := startFed(cmd, w.problems, &w.taken)
	if err != nil {
		return err
	}
	w.noteProgress()
	w.cmd, w.in = cmd, in
	w.segFile.Store(in.f)
	w.log.Info("live stream open", slog.String("camera", w.ident), slog.Int("channel", w.channel),
		slog.String("codec", w.demuxer), slog.Int("fps", fps), slog.String("dir", w.dir))
	if w.rec != nil {
		if err := w.rec.launch(w.ffmpeg, w.demuxer, fps, &w.taken); err != nil {
			w.log.Warn("recording did not start", slog.String("file", w.rec.path), slog.Any("err", err))
			w.endRecording()
		} else {
			w.recFile.Store(w.rec.in.f)
		}
	}
	held, from := w.held, w.recFrom
	w.held = nil
	// The recording takes its held frames first, so a stop order does not wait for the
	// segmenter to take them.
	for i := from; i < len(held); i++ {
		w.record(held[i])
		w.noteProgress()
	}
	if !w.done {
		w.requeue(held)
		return nil
	}
	// The pump is gone: a writer launched by its own stop feeds what it held itself.
	w.endRecording()
	for _, f := range held {
		if err := writeAnnexB(w.in, f.data); err != nil {
			return err
		}
		// Held frames bypass the queue while launch handles the first rate sample. Each
		// completed write tells a full queue that the new process is making progress.
		w.noteProgress()
	}
	return nil
}

// requeue puts the frames launch held back in front of the queue, for the pump to give the
// segmenter one at a time. Called with w.mu held, on the pump.
func (w *writer) requeue(held []heldFrame) {
	if len(held) == 0 {
		return
	}
	items := make([]queued, len(held), len(held)+queueBound)
	for i, f := range held {
		items[i] = queued{frame: &pendingFrame{heldFrame: f, recorded: true}}
	}
	w.qmu.Lock()
	w.queue = append(items, w.queue...)
	w.frames += len(held)
	if w.cond != nil {
		w.cond.Signal()
	}
	w.qmu.Unlock()
}

// noteProgress tells full queues that delivery has advanced. launch calls it outside
// qmu while holding mu; stopping may therefore still interrupt the pipe underneath it.
func (w *writer) noteProgress() {
	w.qmu.Lock()
	w.progress++
	// A writer stopped before its first frame launches without a pump.
	if w.cond != nil {
		w.cond.Signal()
	}
	w.qmu.Unlock()
}

var startCode = []byte{0, 0, 0, 1}

// write queues a frame for the pump goroutine. A full queue waits up to queueWait for
// progress; a stalled pump drops frames until the next key frame rather than leaving the
// sink decoding references to pictures it missed.
func (w *writer) write(frame []byte, key bool, at uint64) error {
	w.qmu.Lock()
	if w.cond == nil {
		w.startPumpLocked()
	}
	for copied := false; ; {
		if w.stopped {
			w.qmu.Unlock()
			return errWriterStopped
		}
		if w.needKey && !key {
			n, logIt := w.dropFrameLocked()
			w.qmu.Unlock()
			if logIt {
				w.logDropped(n)
			}
			return nil
		}
		if w.frames < queueBound {
			if !copied {
				// The joiner reuses its buffer, so a frame that waits is a copy.
				w.qmu.Unlock()
				frame = bytes.Clone(frame)
				copied = true
				w.qmu.Lock()
				continue
			}
			w.queue = append(w.queue, queued{frame: &pendingFrame{heldFrame: heldFrame{data: frame, key: key, at: at}}})
			w.frames++
			w.needKey = false
			w.cond.Signal()
			w.qmu.Unlock()
			return nil
		}
		if !w.waitForRoomLocked() {
			continue
		}
		n, logIt := w.dropFrameLocked()
		w.qmu.Unlock()
		if logIt {
			w.logDropped(n)
		}
		return nil
	}
}

// waitForRoomLocked waits for delivery progress and reports a stall. A queued frame's
// handoff or a held frame accepted during launch resets the wait, even when another
// reader fills its room first. The timer takes qmu before expiring, so its broadcast
// cannot be lost between the checks and cond.Wait.
func (w *writer) waitForRoomLocked() bool {
	progress := w.progress
	expired := false
	timer := time.AfterFunc(queueWait, func() {
		w.qmu.Lock()
		expired = true
		w.cond.Broadcast()
		w.qmu.Unlock()
	})
	defer timer.Stop()
	for !w.stopped && !expired && w.frames >= queueBound && w.progress == progress {
		w.cond.Wait()
	}
	return !w.stopped && expired && w.frames >= queueBound && w.progress == progress
}

func (w *writer) dropFrameLocked() (int64, bool) {
	w.needKey = true
	return w.addDroppedLocked(1)
}

// control runs fn on the pump after the frames already accepted, so a recording starts
// or ends at the point its request was made rather than somewhere inside the queue. If
// the writer stops before the pump reaches it, onStop runs instead of fn.
func (w *writer) control(fn, onStop func()) {
	w.qmu.Lock()
	if w.stopped {
		w.qmu.Unlock()
		onStop()
		return
	}
	if w.cond == nil {
		w.startPumpLocked()
	}
	ctl := &writerCtl{run: fn, onStop: onStop, done: make(chan struct{})}
	w.queue = append(w.queue, queued{ctl: ctl})
	w.cond.Signal()
	w.qmu.Unlock()
	<-ctl.done
}

// startPumpLocked starts the writer goroutine. Called with qmu held.
func (w *writer) startPumpLocked() {
	w.cond = sync.NewCond(&w.qmu)
	done := make(chan struct{})
	w.pumpDone = done
	go w.pump(done)
}

func (w *writer) pump(done chan struct{}) {
	defer close(done)
	for {
		item, ok := w.next()
		if !ok {
			return
		}
		if item.ctl != nil {
			item.ctl.run()
			close(item.ctl.done)
			continue
		}
		if err := w.deliver(item.frame); err != nil {
			w.abort(err)
			return
		}
	}
}

// next takes the oldest queued item. When the writer is stopped it empties the queue
// first and then reports done, so queued frames and controls are not left hanging.
func (w *writer) next() (queued, bool) {
	w.qmu.Lock()
	defer w.qmu.Unlock()
	for len(w.queue) == 0 && !w.stopped {
		w.cond.Wait()
	}
	if len(w.queue) == 0 {
		return queued{}, false
	}
	item := w.queue[0]
	w.queue[0] = queued{}
	w.queue = w.queue[1:]
	if len(w.queue) == 0 {
		w.queue = nil
	}
	if item.ctl == nil {
		w.inHand = item.frame
		w.frames--
		w.progress++
		w.cond.Signal()
	}
	return item, true
}

// abort stops the pump after a delivery failed: the frames still queued are dropped and
// the controls waiting in the queue are told the writer stopped, so no caller hangs.
func (w *writer) abort(err error) {
	w.qmu.Lock()
	wasStopped := w.stopped
	w.stopped = true
	rest := w.queue
	dropped := w.frames
	w.queue, w.frames = nil, 0
	n, logIt := w.addDroppedLocked(int64(dropped))
	if w.cond != nil {
		w.cond.Broadcast()
	}
	w.qmu.Unlock()
	if logIt {
		w.logDropped(n)
	}
	for _, item := range rest {
		if item.ctl != nil {
			item.ctl.onStop()
			close(item.ctl.done)
		}
	}
	if wasStopped {
		return
	}
	if w.onError != nil {
		go w.onError(err)
	} else {
		go w.stop()
	}
}

// deliver hands one queued frame to the writer. Only the pump calls it, so recording
// controls queued around it see the frames in order. mu is not held across the segmenter's
// pipe write, so a stop order can finalize the recording while that write waits.
func (w *writer) deliver(f *pendingFrame) error {
	w.mu.Lock()
	w.qmu.Lock()
	w.inHand = nil
	w.qmu.Unlock()
	if w.done {
		w.mu.Unlock()
		return errWriterStopped
	}
	if w.fps == 0 {
		w.held = append(w.held, f.heldFrame)
		first := w.held[0].at
		if len(w.held) < rateMostHeld && (f.at < first || f.at-first < rateWindowMs) {
			w.mu.Unlock()
			return nil
		}
		err := w.launch(rateOf(w.held))
		w.mu.Unlock()
		return err
	}
	if !f.recorded {
		w.record(f.heldFrame)
	}
	in := w.in
	w.mu.Unlock()
	return writeAnnexB(in, f.data)
}

func (w *writer) addDroppedLocked(n int64) (int64, bool) {
	w.dropped += n
	now := time.Now()
	if w.dropLogAt.IsZero() || now.Sub(w.dropLogAt) >= dropLogEvery {
		n := w.dropped
		w.dropped = 0
		w.dropLogAt = now
		return n, true
	}
	return 0, false
}

func (w *writer) logDropped(n int64) {
	if n <= 0 {
		return
	}
	log := w.log
	if log == nil {
		log = slog.Default()
	}
	log.Warn("live writer queue full, dropping frames",
		slog.String("camera", w.ident), slog.Int("channel", w.channel),
		slog.Int64("dropped", n), slog.Int("bound", queueBound))
}

// interrupt closes the current pipes outside mu so a write blocked on a stalled sink
// returns and shutdown can finish.
func (w *writer) interrupt() {
	if f := w.segFile.Load(); f != nil {
		_ = f.Close()
	}
	if f := w.recFile.Load(); f != nil {
		_ = f.Close()
	}
}

// record writes one frame to the recording, if there is one, and ends a recording that does
// not take it. Called with w.mu held.
func (w *writer) record(f heldFrame) {
	if w.rec == nil {
		return
	}
	if err := w.rec.write(f.data, f.key, f.at); err != nil {
		w.log.Warn("recording stopped writing", slog.String("file", w.rec.path), slog.Any("err", err))
		w.endRecording()
	}
}

// writeAnnexB writes a frame to ffmpeg. Cameras send Annex-B, but not all of them repeat the
// start code on every frame.
func writeAnnexB(out io.Writer, frame []byte) error {
	if !bytes.HasPrefix(frame, startCode) && !bytes.HasPrefix(frame, startCode[1:]) {
		if _, err := out.Write(startCode); err != nil {
			return err
		}
	}
	_, err := out.Write(frame)
	return err
}

func (w *writer) stop() {
	w.stopOnce.Do(w.shutdown)
}

func (w *writer) shutdown() {
	// mu is not taken until after the pump is gone: the pump may be holding it across a
	// pipe write to a stalled sink, and that is the write interrupt has to break.
	w.qmu.Lock()
	w.stopped = true
	if w.cond != nil {
		w.cond.Broadcast()
	}
	done, progress := w.pumpDone, w.progress+w.taken.Load()
	w.qmu.Unlock()

	// Let the pump finish the frames already queued for as long as ffmpeg takes them. If a
	// sink has stalled, close the pipes instead of waiting for feedWait on the shutdown path.
	if done != nil {
		timer := time.NewTimer(stopDrain)
		defer timer.Stop()
		for waiting := true; waiting; {
			select {
			case <-done:
				waiting = false
			case <-timer.C:
				w.qmu.Lock()
				now := w.progress + w.taken.Load()
				w.qmu.Unlock()
				stalled := now == progress
				progress = now
				if stalled {
					w.interrupt()
				}
				timer.Reset(stopDrain)
			}
		}
	}
	w.qmu.Lock()
	n := w.dropped
	w.dropped = 0
	w.qmu.Unlock()
	w.logDropped(n)

	w.mu.Lock()
	if w.done {
		w.mu.Unlock()
		return
	}
	w.done = true
	// A stream that ended inside its first second still leaves what it sent.
	if w.fps == 0 {
		if err := w.launch(rateOf(w.held)); err != nil {
			w.log.Warn("live writer", slog.String("camera", w.ident), slog.Any("err", err))
		}
	}
	// A camera that hangs up while it is being recorded still leaves a recording: the
	// person pressed the button, and what they get is the part that happened.
	w.endRecording()
	cmd := w.cmd
	if cmd != nil {
		_ = w.in.Close()
	}
	w.mu.Unlock()

	// Close waits for the segmenter to exit, so nothing writes into dir once it returns.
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
