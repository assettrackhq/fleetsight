package ftp

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// client is the camera's half: the handful of commands a BSJ recorder actually sends.
type client struct {
	t    *testing.T
	conn net.Conn
	r    *bufio.Reader
}

func dial(t *testing.T, addr string) *client {
	t.Helper()
	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	c := &client{t: t, conn: conn, r: bufio.NewReader(conn)}
	c.expect(220)
	return c
}

// say sends one command and returns the line that came back.
func (c *client) say(line string) string {
	c.t.Helper()
	if _, err := fmt.Fprintf(c.conn, "%s\r\n", line); err != nil {
		c.t.Fatalf("write %q: %v", line, err)
	}
	return c.line()
}

func (c *client) line() string {
	c.t.Helper()
	_ = c.conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		line, err := c.r.ReadString('\n')
		if err != nil {
			c.t.Fatalf("read: %v", err)
		}
		line = strings.TrimRight(line, "\r\n")
		// A multi-line reply (FEAT) ends with "NNN text"; the continuation lines are
		// "NNN-text" or start with a space.
		if len(line) > 3 && line[3] == '-' || strings.HasPrefix(line, " ") {
			continue
		}
		return line
	}
}

func (c *client) expect(code int) string {
	c.t.Helper()
	line := c.line()
	if !strings.HasPrefix(line, strconv.Itoa(code)) {
		c.t.Fatalf("expected %d, got %q", code, line)
	}
	return line
}

func (c *client) must(code int, line string) string {
	c.t.Helper()
	if !strings.HasPrefix(line, strconv.Itoa(code)) {
		c.t.Fatalf("expected %d, got %q", code, line)
	}
	return line
}

// passive reads the port out of a 227 and dials it, which is what a camera does.
func (c *client) passive() net.Conn {
	c.t.Helper()
	line := c.must(227, c.say("PASV"))
	open := strings.Index(line, "(")
	close := strings.Index(line, ")")
	if open < 0 || close < 0 {
		c.t.Fatalf("no address in %q", line)
	}
	parts := strings.Split(line[open+1:close], ",")
	if len(parts) != 6 {
		c.t.Fatalf("expected six numbers in %q", line)
	}
	nums := make([]int, 6)
	for i, p := range parts {
		n, err := strconv.Atoi(strings.TrimSpace(p))
		if err != nil {
			c.t.Fatalf("bad number in %q: %v", line, err)
		}
		nums[i] = n
	}
	addr := fmt.Sprintf("%d.%d.%d.%d:%d", nums[0], nums[1], nums[2], nums[3], nums[4]<<8|nums[5])
	conn, err := net.Dial("tcp", addr)
	if err != nil {
		c.t.Fatalf("dial data %s: %v", addr, err)
	}
	return conn
}

type recorder struct {
	mu      sync.Mutex
	started []Upload
	stored  []Upload
	failed  []Upload
	files   map[string][]byte
}

func serve(t *testing.T, o Options) (*Server, *recorder, string) {
	t.Helper()
	rec := &recorder{files: map[string][]byte{}}
	o.Started = func(u Upload) {
		rec.mu.Lock()
		defer rec.mu.Unlock()
		rec.started = append(rec.started, u)
	}
	o.Ended = func(u Upload, err error) {
		rec.mu.Lock()
		defer rec.mu.Unlock()
		if err != nil {
			rec.failed = append(rec.failed, u)
			return
		}
		rec.stored = append(rec.stored, u)
	}
	o.Store = func(u Upload, r io.Reader) (int64, error) {
		var buf bytes.Buffer
		n, err := io.Copy(&buf, r)
		rec.mu.Lock()
		defer rec.mu.Unlock()
		rec.files[u.Dir+"/"+u.Name] = buf.Bytes()
		return n, err
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	o.Addr = ln.Addr().String()
	s := New(o)
	go func() { _ = s.Serve(ln) }()
	t.Cleanup(func() { _ = s.Close() })
	return s, rec, ln.Addr().String()
}

// TestUploadLandsUnderItsRequest is the whole point of the receiver: the directory the
// camera was told to use is what ties the file to the request that asked for it.
func TestUploadLandsUnderItsRequest(t *testing.T) {
	_, rec, addr := serve(t, Options{User: "fleet", Pass: "secret"})
	c := dial(t, addr)

	c.must(331, c.say("USER fleet"))
	c.must(230, c.say("PASS secret"))
	c.must(200, c.say("TYPE I"))
	c.must(257, c.say("MKD /sd/req_42"))
	c.must(250, c.say("CWD /sd/req_42"))

	clip := bytes.Repeat([]byte("mp4"), 5000)
	data := c.passive()
	c.must(150, c.say("STOR 12345678_1_2_0_alarm.mp4"))
	if _, err := data.Write(clip); err != nil {
		t.Fatalf("write clip: %v", err)
	}
	_ = data.Close()
	c.must(226, c.line())

	rec.mu.Lock()
	defer rec.mu.Unlock()
	if len(rec.started) != 1 || rec.started[0].Dir != "/sd/req_42" {
		t.Fatalf("started: %+v", rec.started)
	}
	if len(rec.stored) != 1 || rec.stored[0].Size != int64(len(clip)) {
		t.Fatalf("stored: %+v", rec.stored)
	}
	got := rec.files["/sd/req_42/12345678_1_2_0_alarm.mp4"]
	if !bytes.Equal(got, clip) {
		t.Fatalf("stored %d bytes, sent %d", len(got), len(clip))
	}
}

func TestLoginIsRequiredBeforeAnythingHappens(t *testing.T) {
	_, rec, addr := serve(t, Options{User: "fleet", Pass: "secret"})
	c := dial(t, addr)

	c.must(331, c.say("USER fleet"))
	c.must(530, c.say("PASS wrong"))
	c.must(530, c.say("PASV"))
	c.must(530, c.say("STOR clip.mp4"))

	rec.mu.Lock()
	defer rec.mu.Unlock()
	if len(rec.started) != 0 {
		t.Fatalf("a transfer started without a login: %+v", rec.started)
	}
}

// A camera that walks out of the root with .. must not produce a key with .. in it.
func TestPathsStayInsideTheRoot(t *testing.T) {
	_, _, addr := serve(t, Options{})
	c := dial(t, addr)
	c.must(230, c.say("USER camera"))

	c.must(250, c.say("CWD /sd/req_1"))
	c.must(250, c.say("CWD ../../../../etc"))
	if got := c.must(257, c.say("PWD")); !strings.Contains(got, `"/etc"`) {
		t.Fatalf("expected /etc, got %q", got)
	}
	if got := resolve("/sd/req_1", "../../.."); got != "/" {
		t.Fatalf("resolve walked out: %q", got)
	}
}

// Resume is refused rather than half-answered: a 350 we do not honour writes a file with
// a hole in it and calls it evidence.
func TestResumeIsRefused(t *testing.T) {
	_, _, addr := serve(t, Options{})
	c := dial(t, addr)
	c.must(230, c.say("USER camera"))
	c.must(502, c.say("REST 1024"))
}

func TestPassivePortsStayInTheConfiguredRange(t *testing.T) {
	// Two ports, three sessions: the range is walked and reused rather than exhausted.
	base := freePorts(t, 2)
	_, _, addr := serve(t, Options{PassiveFrom: base[0], PassiveTo: base[1]})

	for range 3 {
		c := dial(t, addr)
		c.must(230, c.say("USER camera"))
		line := c.must(227, c.say("PASV"))
		open, close := strings.Index(line, "("), strings.Index(line, ")")
		parts := strings.Split(line[open+1:close], ",")
		hi, _ := strconv.Atoi(parts[4])
		lo, _ := strconv.Atoi(parts[5])
		port := hi<<8 | lo
		if port < base[0] || port > base[1] {
			t.Fatalf("passive port %d is outside %d–%d", port, base[0], base[1])
		}
		c.must(221, c.say("QUIT"))
	}
}

// freePorts returns n ports that were free a moment ago, which is the best any test can do.
func freePorts(t *testing.T, n int) []int {
	t.Helper()
	ports := make([]int, 0, n)
	for range n {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatalf("listen: %v", err)
		}
		ports = append(ports, ln.Addr().(*net.TCPAddr).Port)
		_ = ln.Close()
	}
	if ports[0] > ports[1] {
		ports[0], ports[1] = ports[1], ports[0]
	}
	return ports
}

func TestShutdownWaitsForASessionThenCutsIt(t *testing.T) {
	s, _, addr := serve(t, Options{})
	c := dial(t, addr)

	finished := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		finished <- s.Shutdown(ctx)
	}()
	select {
	case err := <-finished:
		t.Fatalf("Shutdown returned with a session open: %v", err)
	case <-time.After(200 * time.Millisecond):
	}
	_ = c.conn.Close()
	if err := <-finished; err != nil {
		t.Fatalf("a session that ended on its own is not an error: %v", err)
	}

	s2, _, addr2 := serve(t, Options{})
	c2 := dial(t, addr2)
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if err := s2.Shutdown(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("want the deadline, got %v", err)
	}
	_ = c2.conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := c2.r.ReadByte(); err == nil {
		t.Fatal("the session was not cut at the deadline")
	}
}

// A transfer past the limit still closes the row Started opened, or the screen says
// "transferring" until the platform's timeout.
func TestATransferThatFailsClosesItsRow(t *testing.T) {
	_, rec, addr := serve(t, Options{User: "fleet", Pass: "secret", MaxBytes: 10})
	c := dial(t, addr)
	c.must(331, c.say("USER fleet"))
	c.must(230, c.say("PASS secret"))
	c.must(200, c.say("TYPE I"))

	data := c.passive()
	c.must(150, c.say("STOR big.mp4"))
	_, _ = data.Write(bytes.Repeat([]byte("x"), 100))
	_ = data.Close()
	c.must(552, c.line())

	rec.mu.Lock()
	defer rec.mu.Unlock()
	if len(rec.started) != 1 || len(rec.failed) != 1 || len(rec.stored) != 0 {
		t.Fatalf("started %d, failed %d, stored %d", len(rec.started), len(rec.failed), len(rec.stored))
	}
}
