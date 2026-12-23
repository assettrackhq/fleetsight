// What each camera's SIM has moved through this gateway, per UTC day: the number a data
// plan bills and a fair-use allowance is measured against.
package meter

import (
	"context"
	"encoding/json"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/contract"
)

type key struct{ ident, day string }

type total struct {
	bytes int64
	dirty bool
}

// dayLabel is the last UTC day formatted for a total, so a counted read or write reuses
// the string until the UTC date changes.
type dayLabel struct {
	year  int
	month time.Month
	day   int
	name  string
}

// shardCount spreads cameras across independent locks and maps, so one busy camera's
// counted reads and writes do not serialize every other camera's.
const shardCount = 32

type shard struct {
	mu     sync.Mutex
	totals map[key]*total
}

// Meter keeps running totals per camera and day. The platform keeps the larger of what it
// has and what it is sent, so the totals survive a restart in a file next to the spool:
// starting again from zero would report less than was already counted, and be ignored.
//
// note: one gateway per camera is assumed; two replicas each sending their own total for the
// same camera would undercount. Sending deltas keyed by gateway is the upgrade path.
type Meter struct {
	path string
	now  func() time.Time

	// label caches the formatted day so the common case of Add allocates nothing.
	label  atomic.Pointer[dayLabel]
	shards [shardCount]shard
}

// Open reads the totals saved at path. A missing or unreadable file starts from nothing,
// said out loud: refusing to start would take the cameras off the air over a counter.
func Open(path string, now func() time.Time) *Meter {
	if now == nil {
		now = time.Now
	}
	m := &Meter{path: path, now: now}
	for i := range m.shards {
		m.shards[i].totals = map[key]*total{}
	}
	if path == "" {
		return m
	}
	body, err := os.ReadFile(path)
	if err != nil {
		if !os.IsNotExist(err) {
			slog.Error("usage totals not read, counting from zero", slog.String("file", path), slog.Any("err", err))
		}
		return m
	}
	var saved []contract.Usage
	if err := json.Unmarshal(body, &saved); err != nil {
		slog.Error("usage totals not read, counting from zero", slog.String("file", path), slog.Any("err", err))
		return m
	}
	for _, u := range saved {
		sh := &m.shards[shardIndex(u.Ident)]
		sh.totals[key{u.Ident, u.Day}] = &total{bytes: u.Bytes}
	}
	return m
}

// Add counts n bytes for ident today. A nil Meter counts nothing.
func (m *Meter) Add(ident string, n int64) {
	if m == nil || ident == "" || n <= 0 {
		return
	}
	k := key{ident, m.dayOf(m.now())}
	sh := &m.shards[shardIndex(ident)]
	sh.mu.Lock()
	t := sh.totals[k]
	if t == nil {
		if sh.totals == nil {
			sh.totals = map[key]*total{}
		}
		t = &total{}
		sh.totals[k] = t
	}
	t.bytes += n
	t.dirty = true
	sh.mu.Unlock()
}

// Flush returns the totals that grew since the last flush and saves what is still counting.
// A day before today that has been flushed is forgotten: nothing adds to it any more.
func (m *Meter) Flush() []contract.Usage {
	if m == nil {
		return nil
	}
	today := m.dayOf(m.now())
	var out, keep []contract.Usage
	for i := range m.shards {
		sh := &m.shards[i]
		sh.mu.Lock()
		for k, t := range sh.totals {
			u := contract.Usage{Ident: k.ident, Day: k.day, Bytes: t.bytes}
			if t.dirty {
				out = append(out, u)
				t.dirty = false
			}
			if k.day < today {
				delete(sh.totals, k)
				continue
			}
			keep = append(keep, u)
		}
		sh.mu.Unlock()
	}
	sortUsage(out)
	sortUsage(keep)
	m.save(keep)
	return out
}

// DefaultEvery is how often the day's totals go to the platform. A minute is as fresh as a
// monthly allowance needs, and what a crash loses.
const DefaultEvery = time.Minute

// Send flushes and hands each total that grew to send.
func (m *Meter) Send(send func(contract.Usage)) {
	for _, u := range m.Flush() {
		send(u)
	}
}

// Report sends the totals that grew every interval until ctx ends. What the last interval
// counted is the caller's to send once nothing adds to it any more.
func (m *Meter) Report(ctx context.Context, every time.Duration, send func(contract.Usage)) {
	tick := time.NewTicker(every)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			m.Send(send)
		}
	}
}

func (m *Meter) save(totals []contract.Usage) {
	if m.path == "" {
		return
	}
	body, _ := json.Marshal(totals)
	tmp := m.path + ".tmp"
	err := os.MkdirAll(filepath.Dir(m.path), 0o755)
	if err == nil {
		err = os.WriteFile(tmp, body, 0o644)
	}
	if err == nil {
		err = os.Rename(tmp, m.path)
	}
	if err != nil {
		slog.Error("usage totals not saved", slog.String("file", m.path), slog.Any("err", err))
	}
}

func day(t time.Time) string { return t.UTC().Format(time.DateOnly) }

// shardIndex hashes an ident to a shard without allocating.
func shardIndex(ident string) int {
	h := uint32(2166136261)
	for i := 0; i < len(ident); i++ {
		h ^= uint32(ident[i])
		h *= 16777619
	}
	return int(h % shardCount)
}

// dayOf is day with the last formatted date kept, so the common case allocates nothing.
func (m *Meter) dayOf(t time.Time) string {
	u := t.UTC()
	y, mo, d := u.Date()
	if l := m.label.Load(); l != nil && l.year == y && l.month == mo && l.day == d {
		return l.name
	}
	name := u.Format(time.DateOnly)
	m.label.Store(&dayLabel{year: y, month: mo, day: d, name: name})
	return name
}

func sortUsage(u []contract.Usage) {
	sort.Slice(u, func(i, j int) bool {
		if u[i].Day != u[j].Day {
			return u[i].Day < u[j].Day
		}
		return u[i].Ident < u[j].Ident
	})
}

// Conns counts the bytes of every connection one listener accepts. A connection is
// anonymous until the protocol on top of it says which camera it is; what it moved before
// that is held and counted once it is named, and dropped if it never is — a refused or
// unknown caller is not anybody's traffic.
type Conns struct {
	m *Meter

	mu    sync.Mutex
	conns map[string]*conn
}

// Conns makes the counter for one listener. On a nil Meter it wraps nothing.
func (m *Meter) Conns() *Conns { return &Conns{m: m, conns: map[string]*conn{}} }

// Wrap returns l with its connections counted.
func (c *Conns) Wrap(l net.Listener) net.Listener {
	if c == nil || c.m == nil {
		return l
	}
	return &listener{Listener: l, conns: c}
}

// Name says which camera the connection from remote is. Remote is the peer address as
// RemoteAddr().String() gives it, which is what every protocol server on top has.
func (c *Conns) Name(remote, ident string) {
	if c == nil || c.m == nil || ident == "" {
		return
	}
	c.mu.Lock()
	cn := c.conns[remote]
	c.mu.Unlock()
	if cn == nil {
		return
	}
	cn.mu.Lock()
	cn.ident = ident
	held := cn.held
	cn.held = 0
	cn.mu.Unlock()
	c.m.Add(ident, held)
}

type listener struct {
	net.Listener
	conns *Conns
}

func (l *listener) Accept() (net.Conn, error) {
	nc, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}
	cn := &conn{Conn: nc, conns: l.conns, remote: nc.RemoteAddr().String()}
	l.conns.mu.Lock()
	l.conns.conns[cn.remote] = cn
	l.conns.mu.Unlock()
	return cn, nil
}

// conn counts both directions: a SIM is billed for what it receives as well as what it sends.
type conn struct {
	net.Conn
	conns  *Conns
	remote string

	mu    sync.Mutex
	ident string
	held  int64
}

func (c *conn) Read(b []byte) (int, error) {
	n, err := c.Conn.Read(b)
	c.count(n)
	return n, err
}

func (c *conn) Write(b []byte) (int, error) {
	n, err := c.Conn.Write(b)
	c.count(n)
	return n, err
}

func (c *conn) Close() error {
	c.conns.mu.Lock()
	if c.conns.conns[c.remote] == c {
		delete(c.conns.conns, c.remote)
	}
	c.conns.mu.Unlock()
	return c.Conn.Close()
}

func (c *conn) count(n int) {
	if n <= 0 {
		return
	}
	c.mu.Lock()
	ident := c.ident
	if ident == "" {
		c.held += int64(n)
	}
	c.mu.Unlock()
	if ident != "" {
		c.conns.m.Add(ident, int64(n))
	}
}
