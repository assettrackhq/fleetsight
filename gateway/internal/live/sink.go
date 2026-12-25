// A sink is one ffmpeg and the frames on their way to it. The segmenter and the recording have
// one each, so neither can hold up the other.
package live

import (
	"bytes"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"sync"
	"sync/atomic"
	"time"
)

// queueBound is how many frames may wait for one ffmpeg. A full queue gives a healthy one time
// to take a frame; only one that makes no progress loses frames, protecting the gateway from a
// stalled process while memory stays bounded.
const queueBound = 64

// queueWait is how long a full queue lets ffmpeg make progress before the reader drops
// a frame. Starting ffmpeg can take longer than ordinary delivery on a loaded host; one
// second permits that without waiting out a stalled pipe.
const queueWait = time.Second

// dropLogEvery limits the drop warning to one line per interval with the count since the
// last one: a stalled sink would otherwise write a line for every frame the camera sends.
const dropLogEvery = 5 * time.Second

// stopDrain is how often the segmenter's closed sink is checked for ffmpeg still taking its frames, piece by
// piece. A check that finds no progress since the last one closes the pipe, so a stalled ffmpeg
// holds the end of its sink for less than two of these. It is as long as queueWait, since ffmpeg
// may still be starting.
const stopDrain = queueWait

type heldFrame struct {
	data []byte
	key  bool
	at   uint64
}

// sink queues frames from the moment it is made and writes them once run is called. Its lock is
// never held while a process starts or a pipe is written.
type sink struct {
	log *slog.Logger
	cmd *exec.Cmd // set by run, read once done is closed

	mu        sync.Mutex
	cond      *sync.Cond
	queue     []heldFrame
	closed    bool
	needKey   bool
	dropped   int64
	dropLogAt time.Time

	// file is the pipe end drain closes under a write that ffmpeg does not take.
	file atomic.Pointer[os.File]
	// taken counts the process starting and every piece it took, to tell slow from stalled.
	taken atomic.Uint64
	// launched is closed once ffmpeg runs or failed to start, which launchErr then says.
	launched  chan struct{}
	launchErr error
	// done is closed when nothing more is written and the pipe is closed.
	done chan struct{}
}

func newSink(log *slog.Logger) *sink {
	k := &sink{log: log, launched: make(chan struct{}), done: make(chan struct{})}
	k.cond = sync.NewCond(&k.mu)
	return k
}

// offer queues a frame, waiting for room until the deadline. A sink that made none drops frames
// until the next key frame rather than leaving ffmpeg decoding references to pictures it missed.
func (k *sink) offer(f heldFrame, deadline time.Time) {
	k.mu.Lock()
	if len(k.queue) >= queueBound {
		// The timer takes mu, so its broadcast cannot fall between the check and cond.Wait.
		timer := time.AfterFunc(time.Until(deadline), func() {
			k.mu.Lock()
			defer k.mu.Unlock()
			k.cond.Broadcast()
		})
		defer timer.Stop()
	}
	skip := k.needKey && !f.key
	for !k.closed && !skip && len(k.queue) >= queueBound && time.Now().Before(deadline) {
		k.cond.Wait()
	}
	var lost int64
	switch {
	case k.closed:
	case skip || len(k.queue) >= queueBound:
		k.needKey = true
		lost = k.dropLocked(1)
	default:
		k.queue = append(k.queue, f)
		k.needKey = false
		k.cond.Broadcast()
	}
	k.mu.Unlock()
	k.logDropped(lost)
}

// next takes the oldest frame, and says false once the sink is closed and empty.
func (k *sink) next() (heldFrame, bool) {
	k.mu.Lock()
	defer k.mu.Unlock()
	for len(k.queue) == 0 && !k.closed {
		k.cond.Wait()
	}
	if len(k.queue) == 0 {
		return heldFrame{}, false
	}
	f := k.queue[0]
	k.queue[0] = heldFrame{}
	k.queue = k.queue[1:]
	k.cond.Broadcast()
	return f, true
}

// run starts ffmpeg and gives it every frame, through write, until the sink is closed and empty.
// An error means ffmpeg did not start or stopped taking frames; the ones left are dropped.
func (k *sink) run(start func() (*exec.Cmd, pipe, error), write func(io.Writer, heldFrame) error) error {
	defer close(k.done)
	cmd, in, err := start()
	k.launchErr = err
	if err == nil {
		k.cmd = cmd
		k.file.Store(in.f)
		k.taken.Add(1)
	}
	close(k.launched)
	for err == nil {
		f, more := k.next()
		if !more {
			break
		}
		err = write(in, f)
	}
	if k.cmd != nil {
		_ = in.Close()
	}

	k.mu.Lock()
	k.closed = true
	k.dropped += int64(len(k.queue))
	k.queue = nil
	lost := k.dropped
	k.dropped = 0
	k.cond.Broadcast()
	k.mu.Unlock()
	k.logDropped(lost)
	return err
}

// close takes no more frames; the ones queued still go to ffmpeg.
func (k *sink) close() {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.closed = true
	k.cond.Broadcast()
}

// drain is for a caller that must not be held up: it waits for a closed sink to give ffmpeg its queued frames, for as long as ffmpeg takes
// them. The pipe of one that has stalled is closed instead of waiting for feedWait.
func (k *sink) drain() {
	tick := time.NewTicker(stopDrain)
	defer tick.Stop()
	for last := k.taken.Load(); ; {
		select {
		case <-k.done:
			return
		case <-tick.C:
			now := k.taken.Load()
			if f := k.file.Load(); now == last && f != nil {
				_ = f.Close()
			}
			last = now
		}
	}
}

func (k *sink) drained() bool {
	select {
	case <-k.done:
		return true
	default:
		return false
	}
}

// rate is the frame rate the frames still queued say; see rateOf.
func (k *sink) rate() (fps int, sampled bool) {
	k.mu.Lock()
	defer k.mu.Unlock()
	return rateOf(k.queue), rateSampled(k.queue)
}

// dropLocked counts lost frames and returns how many to log now, if any.
func (k *sink) dropLocked(n int64) int64 {
	k.dropped += n
	now := time.Now()
	if !k.dropLogAt.IsZero() && now.Sub(k.dropLogAt) < dropLogEvery {
		return 0
	}
	n, k.dropped, k.dropLogAt = k.dropped, 0, now
	return n
}

func (k *sink) logDropped(n int64) {
	if n > 0 {
		k.log.Warn("live writer queue full, dropping frames", slog.Int64("dropped", n), slog.Int("bound", queueBound))
	}
}

var startCode = []byte{0, 0, 0, 1}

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
