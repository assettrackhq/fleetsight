// What stands between the open port and the protocol layer: a cap on connections, a short
// leash on the ones that have not said who they are, and the count of what is still running
// when the listener is shut.
package ingest

import (
	"log/slog"
	"net"
	"sync"
	"sync/atomic"
	"time"
)

// refusalLogEvery is how many refused connections pass between two log lines: a flood is
// one line a hundred, not a line each.
const refusalLogEvery = 100

// gate wraps the listener the protocol layer serves on. Zero limits mean none.
//
// The library sets a read deadline from its idle timeout before every read and offers no
// hook for a different one before a terminal is known, so the leash is put on the
// connection: until admit is called for it, no read deadline lies further than preAuth
// from the accept.
type gate struct {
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

func newGate(preAuth time.Duration, maxConns, maxPerIP int, now func() time.Time) *gate {
	g := &gate{
		preAuth: preAuth, maxConns: maxConns, maxPerIP: maxPerIP, now: now,
		perIP: map[string]int{}, byAddr: map[string]*gconn{},
	}
	g.cond = sync.NewCond(&g.mu)
	return g
}

func (g *gate) wrap(l net.Listener) net.Listener { return &gateListener{Listener: l, g: g} }

// admit lifts the leash from the connection a session runs on.
func (g *gate) admit(remote string) {
	g.mu.Lock()
	c := g.byAddr[remote]
	g.mu.Unlock()
	if c != nil {
		c.admitted.Store(true)
	}
}

// hold and release bracket a session from its first message to the end of its OnClose, a
// stretch the connection count alone does not cover: the library closes the socket first.
func (g *gate) hold() {
	g.mu.Lock()
	g.live++
	g.mu.Unlock()
}

func (g *gate) release() {
	g.mu.Lock()
	g.live--
	g.cond.Broadcast()
	g.mu.Unlock()
}

// begin makes every connection refused from now on and every session that ends from now on
// one the shutdown ended.
func (g *gate) begin() {
	g.mu.Lock()
	g.closing = true
	g.mu.Unlock()
}

// shut closes every open connection, including those the library has not
// registered under a terminal number yet and so does not close itself, and waits until none
// of them or their sessions is still running, or the wait runs out. It says whether
// everything finished.
func (g *gate) shut(wait time.Duration) bool {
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

func (g *gate) isClosing() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.closing
}

// take counts a new connection, or says no.
func (g *gate) take(ip string) bool {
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
		return false
	}
	g.perIP[ip]++
	g.live++
	return true
}

type gateListener struct {
	net.Listener
	g *gate
}

// Accept never returns for a refused connection: the library stops serving on any accept
// error that is not a timeout, so a refusal has to be handled where it is made.
func (l *gateListener) Accept() (net.Conn, error) {
	for {
		nc, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		remote := nc.RemoteAddr().String()
		ip := hostOf(remote)
		if !l.g.take(ip) {
			_ = nc.Close()
			continue
		}
		c := &gconn{Conn: nc, g: l.g, remote: remote, ip: ip, born: l.g.now()}
		l.g.mu.Lock()
		l.g.byAddr[remote] = c
		l.g.mu.Unlock()
		return c, nil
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
	g      *gate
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
