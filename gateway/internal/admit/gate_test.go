package admit

import (
	"net"
	"sync"
	"testing"
	"time"
)

type temporaryError struct {
	timeout bool
	temp    bool
}

func (e temporaryError) Error() string   { return "accept failed temporarily" }
func (e temporaryError) Timeout() bool   { return e.timeout }
func (e temporaryError) Temporary() bool { return e.temp }

// scriptedListener hands out errors and at most one connection before reporting net.ErrClosed.
type scriptedListener struct {
	mu    sync.Mutex
	steps []any
	conn  net.Conn
	done  bool
}

func (l *scriptedListener) Accept() (net.Conn, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.steps) > 0 {
		step := l.steps[0]
		l.steps = l.steps[1:]
		if err, ok := step.(error); ok {
			return nil, err
		}
		return step.(net.Conn), nil
	}
	if l.conn != nil {
		c := l.conn
		l.conn = nil
		return c, nil
	}
	return nil, net.ErrClosed
}

func (l *scriptedListener) Close() error   { return nil }
func (l *scriptedListener) Addr() net.Addr { return dummyAddr("test") }

type dummyAddr string

func (a dummyAddr) Network() string { return "test" }
func (a dummyAddr) String() string  { return string(a) }

func TestATemporaryAcceptErrorDoesNotEndTheListener(t *testing.T) {
	for _, err := range []error{
		temporaryError{temp: true},
		temporaryError{timeout: true},
	} {
		server, client := net.Pipe()
		l := &scriptedListener{steps: []any{err}, conn: server}
		g := NewGate(time.Second, 0, 0, time.Now)
		wrapped := g.Wrap(l)

		got, acceptErr := wrapped.Accept()
		if acceptErr != nil {
			t.Fatalf("Accept after %v: %v", err, acceptErr)
		}
		_ = got.Close()
		_ = client.Close()
	}
}

// A connection accepted just as Close begins must be seen by Shut, not inserted after it
// has already taken the snapshot and found nothing to close.
func TestShutSeesAConnectionAcceptedAsItBegins(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	now := func() time.Time {
		once.Do(func() {
			close(entered)
			<-release
		})
		return time.Now()
	}

	server, client := net.Pipe()
	defer client.Close()
	l := &scriptedListener{conn: server}
	g := NewGate(time.Second, 0, 0, now)
	wrapped := g.Wrap(l)

	type result struct {
		conn net.Conn
		err  error
	}
	accepted := make(chan result, 1)
	go func() {
		c, err := wrapped.Accept()
		accepted <- result{c, err}
	}()
	<-entered
	g.Begin()
	shut := g.Shut(100 * time.Millisecond)
	close(release)

	if !shut {
		t.Fatal("Shut timed out on a connection accepted before it took its snapshot")
	}
	if res := <-accepted; res.conn != nil {
		t.Fatal("a connection accepted after Begin was handed to the protocol")
	}
}
