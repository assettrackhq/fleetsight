// What stands between the open port and the protocol layer: a cap on connections, a short
// leash on the ones that have not said who they are, and the count of what is still running
// when the listener is shut.
package admit

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"sync"
	"sync/atomic"
	"time"
)

// refusalLogEvery is how many refused connections pass between two log lines: a flood is
// one line a hundred, not a line each.
const refusalLogEvery = 100

// ShutWait bounds how long a listener's Close waits for the handlers still running.
const ShutWait = 5 * time.Second

// A temporary accept error is retried with this backoff so a full descriptor table
// or an aborted handshake does not stop the listener and does not spin it.
const (
	acceptRetryMin = 5 * time.Millisecond
	acceptRetryMax = time.Second
)

// keepalive has the kernel probe a quiet connection and close it when nobody answers: a dead
// modem is found in about ninety seconds while a device that is only quiet stays connected.
var keepalive = net.ListenConfig{KeepAliveConfig: net.KeepAliveConfig{
	Enable: true, Idle: 30 * time.Second, Interval: 15 * time.Second, Count: 4,
}}

// Listen opens the TCP port a device dials, with keepalive on every connection it accepts.
func Listen(addr string) (net.Listener, error) {
	return keepalive.Listen(context.Background(), "tcp", addr)
}

// Gate wraps the listener the protocol layer serves on. Zero limits mean none.
//
// The library sets a read deadline from its idle timeout before every read and offers no
// hook for a different one before a terminal is known, so the leash is put on the
// connection: until Admit is called for it, no read deadline lies further than preAuth
// from the accept.
type Gate struct {
	preAuth  time.Duration
	maxConns int
	maxPerIP int
	now      func() time.Time

	mu      sync.Mutex
	cond    *sync.Cond
	closing bool
	live    int // connections open, plus sessions whose OnClose has not returned
	perIP   map[string]int
	byAddr  map[string]*gconn
	refused int
}

func NewGate(preAuth time.Duration, maxConns, maxPerIP int, now func() time.Time) *Gate {
	g := &Gate{
		preAuth: preAuth, maxConns: maxConns, maxPerIP: maxPerIP, now: now,
		perIP: map[string]int{}, byAddr: map[string]*gconn{},
	}
	g.cond = sync.NewCond(&g.mu)
	return g
}

func (g *Gate) Wrap(l net.Listener) net.Listener { return &gateListener{Listener: l, g: g} }

// Admit lifts the leash from the connection a session runs on.
func (g *Gate) Admit(remote string) {
	g.mu.Lock()
	c := g.byAddr[remote]
	g.mu.Unlock()
	if c != nil {
		c.admitted.Store(true)
	}
}

// Hold and Release bracket a session from its first message to the end of its OnClose, a
// stretch the connection count alone does not cover: the library closes the socket first.
func (g *Gate) Hold() {
	g.mu.Lock()
	g.live++
	g.mu.Unlock()
}

func (g *Gate) Release() {
	g.mu.Lock()
	g.live--
	g.cond.Broadcast()
	g.mu.Unlock()
}

// Begin makes every connection refused from now on and every session that ends from now on
// one the shutdown ended.
func (g *Gate) Begin() {
	g.mu.Lock()
	g.closing = true
	g.mu.Unlock()
}

// Shut closes every open connection, including those the library has not
// registered under a terminal number yet and so does not close itself, and waits until none
// of them or their sessions is still running, or the wait runs out. It says whether
// everything finished.
func (g *Gate) Shut(wait time.Duration) bool {
	g.mu.Lock()
	open := make([]*gconn, 0, len(g.byAddr))
	for _, c := range g.byAddr {
		open = append(open, c)
	}
	g.mu.Unlock()
	for _, c := range open {
		_ = c.Close()
	}

	expired := false
	timer := time.AfterFunc(wait, func() {
		g.mu.Lock()
		expired = true
		g.cond.Broadcast()
		g.mu.Unlock()
	})
	defer timer.Stop()
	g.mu.Lock()
	defer g.mu.Unlock()
	for g.live > 0 && !expired {
		g.cond.Wait()
	}
	return g.live == 0
}

func (g *Gate) Closing() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.closing
}

// take counts a new connection and registers it in the same step, or says no.
func (g *Gate) take(nc net.Conn, remote, ip string, born time.Time) *gconn {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.closing ||
		(g.maxConns > 0 && len(g.byAddr) >= g.maxConns) ||
		(g.maxPerIP > 0 && g.perIP[ip] >= g.maxPerIP) {
		g.refused++
		if g.refused%refusalLogEvery == 1 {
			slog.Warn("connection refused: over the connection limit",
				slog.String("ip", ip), slog.Int("refused", g.refused),
				slog.Int("open", len(g.byAddr)), slog.Int("fromThisIP", g.perIP[ip]))
		}
		return nil
	}
	c := &gconn{Conn: nc, g: g, remote: remote, ip: ip, born: born}
	g.perIP[ip]++
	g.live++
	g.byAddr[remote] = c
	return c
}

func temporaryAcceptError(err error) bool {
	var ne net.Error
	return errors.As(err, &ne) && (ne.Timeout() || ne.Temporary())
}

type gateListener struct {
	net.Listener
	g *Gate
}

// Accept never returns for a refused connection: the library stops serving on any accept
// error that is not a timeout, so a refusal has to be handled where it is made.
func (l *gateListener) Accept() (net.Conn, error) {
	retry := acceptRetryMin
	for {
		nc, err := l.Listener.Accept()
		if err != nil {
			if l.g.Closing() || !temporaryAcceptError(err) {
				return nil, err
			}
			time.Sleep(retry)
			retry = min(retry*2, acceptRetryMax)
			continue
		}
		retry = acceptRetryMin
		remote := nc.RemoteAddr().String()
		ip := hostOf(remote)
		born := l.g.now()
		if c := l.g.take(nc, remote, ip, born); c != nil {
			return c, nil
		}
		_ = nc.Close()
	}
}

func hostOf(remote string) string {
	if host, _, err := net.SplitHostPort(remote); err == nil {
		return host
	}
	return remote
}

type gconn struct {
	net.Conn
	g      *Gate
	remote string
	ip     string
	born   time.Time

	admitted atomic.Bool
	once     sync.Once
}

// SetReadDeadline clamps what the library asks for until the connection is admitted. A zero
// time, which would mean no deadline, is clamped too.
func (c *gconn) SetReadDeadline(t time.Time) error {
	if c.g.preAuth > 0 && !c.admitted.Load() {
		if limit := c.born.Add(c.g.preAuth); t.IsZero() || t.After(limit) {
			t = limit
		}
	}
	return c.Conn.SetReadDeadline(t)
}

func (c *gconn) Close() error {
	c.once.Do(func() {
		c.g.mu.Lock()
		if c.g.byAddr[c.remote] == c {
			delete(c.g.byAddr, c.remote)
		}
		if c.g.perIP[c.ip]--; c.g.perIP[c.ip] <= 0 {
			delete(c.g.perIP, c.ip)
		}
		c.g.live--
		c.g.cond.Broadcast()
		c.g.mu.Unlock()
	})
	return c.Conn.Close()
}
