// The ffmpeg processes the media server runs: how they are fed, heard and stopped.
package live

import (
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strings"
	"sync/atomic"
	"time"
)

// feedWait is how long ffmpeg may leave a frame unread before it counts as stuck. A process
// that keeps up with a camera takes a frame in microseconds; one that has not for this long
// sits on a full disk or has hung, and the writer goroutine gives up on the frame.
const feedWait = 5 * time.Second

// tailBytes is how much of what ffmpeg says is kept. At -loglevel error a stream of broken
// frames is a line each for as long as the camera sends them, and only the end is read.
const tailBytes = 4 << 10

// feedPiece is how much of a frame goes into the pipe before it counts as taken: small enough
// that a slow reader of a large frame is told from one that has stopped.
const feedPiece = 16 << 10

// pipe is ffmpeg's stdin, and a write to it gives up after feedWait. taken counts the pieces
// written.
type pipe struct {
	f     *os.File
	taken *atomic.Uint64
}

func (p pipe) Write(b []byte) (int, error) {
	if err := p.f.SetWriteDeadline(time.Now().Add(feedWait)); err != nil {
		return 0, err
	}
	written := 0
	for piece := range slices.Chunk(b, feedPiece) {
		n, err := p.f.Write(piece)
		written += n
		if err != nil {
			return written, err
		}
		p.taken.Add(1)
	}
	return written, nil
}

func (p pipe) Close() error { return p.f.Close() }

// startFed starts cmd reading from a pipe this side can put a deadline on, which the pipe
// exec.Cmd.StdinPipe returns cannot, and counts what it takes in taken.
func startFed(cmd *exec.Cmd, said *tail, taken *atomic.Uint64) (pipe, error) {
	r, w, err := os.Pipe()
	if err != nil {
		return pipe{}, err
	}
	cmd.Stdin, cmd.Stderr = r, said
	err = cmd.Start()
	_ = r.Close()
	if err != nil {
		_ = w.Close()
		return pipe{}, fmt.Errorf("ffmpeg: %w", err)
	}
	return pipe{f: w, taken: taken}, nil
}

// tail is the last tailBytes ffmpeg wrote to stderr. It is read only once the process has
// been waited for, so exec's copying goroutine is done with it.
type tail struct{ buf []byte }

func (t *tail) Write(p []byte) (int, error) {
	n := len(p)
	if n >= tailBytes {
		t.buf = append(t.buf[:0], p[n-tailBytes:]...)
		return n, nil
	}
	if over := len(t.buf) + n - tailBytes; over > 0 {
		t.buf = append(t.buf[:0], t.buf[over:]...)
	}
	t.buf = append(t.buf, p...)
	return n, nil
}

func (t *tail) String() string { return strings.TrimSpace(string(t.buf)) }

// reap waits for a stopped process to exit, and kills it when it has not within limit.
func reap(cmd *exec.Cmd, limit time.Duration) error {
	wait := make(chan error, 1)
	go func() { wait <- cmd.Wait() }()
	select {
	case err := <-wait:
		return err
	case <-time.After(limit):
		_ = cmd.Process.Kill()
		<-wait
		return fmt.Errorf("did not exit within %s and was killed", limit)
	}
}
