// The ffmpeg processes the media server runs: how they are fed, heard and stopped.
package live

import (
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"
)

// feedWait is how long ffmpeg may leave a frame unread before it counts as stuck. A process
// that keeps up with a camera takes a frame in microseconds; one that has not for this long
// sits on a full disk or has hung, and the frame path holds its writer's lock while it waits.
const feedWait = 5 * time.Second

// tailBytes is how much of what ffmpeg says is kept. At -loglevel error a stream of broken
// frames is a line each for as long as the camera sends them, and only the end is read.
const tailBytes = 4 << 10

// pipe is ffmpeg's stdin, and a write to it gives up after feedWait.
type pipe struct{ f *os.File }

func (p pipe) Write(b []byte) (int, error) {
	if err := p.f.SetWriteDeadline(time.Now().Add(feedWait)); err != nil {
		return 0, err
	}
	return p.f.Write(b)
}

func (p pipe) Close() error { return p.f.Close() }

// startFed starts cmd reading from a pipe this side can put a deadline on, which the pipe
// exec.Cmd.StdinPipe returns cannot.
func startFed(cmd *exec.Cmd, said *tail) (pipe, error) {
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
	return pipe{w}, nil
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
