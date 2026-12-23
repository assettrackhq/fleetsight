package ftp

import (
	"bytes"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
	"time"
)

func TestDotDotIsNotAFileName(t *testing.T) {
	_, rec, addr := serve(t, Options{Pass: testPass})
	c := dial(t, addr)
	login(c, "cam")
	data := c.passive()
	defer data.Close()
	c.must(553, c.say("STOR .."))
	if len(rec.files) != 0 {
		t.Fatalf("a transfer started for ..: %+v", rec.files)
	}
}

func TestALineWithNoEndClosesTheSession(t *testing.T) {
	_, _, addr := serve(t, Options{Pass: testPass})
	c := dial(t, addr)
	if _, err := c.conn.Write(bytes.Repeat([]byte("A"), lineMax+10)); err != nil {
		t.Fatal(err)
	}
	c.expect(500)
	_ = c.conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	// EOF or a reset, depending on whether the unread rest of the line was still queued.
	var timeout net.Error
	if _, err := c.r.ReadByte(); err == nil || errors.As(err, &timeout) && timeout.Timeout() {
		t.Fatalf("session still open: %v", err)
	}
}

func TestFeatOffersOnlyWhatIsServed(t *testing.T) {
	_, _, addr := serve(t, Options{Pass: testPass})
	c := dial(t, addr)
	if _, err := c.conn.Write([]byte("FEAT\r\n")); err != nil {
		t.Fatal(err)
	}
	var lines []string
	for {
		line, err := c.r.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		lines = append(lines, line)
		if strings.HasPrefix(line, "211 ") {
			break
		}
	}
	if strings.Contains(strings.Join(lines, ""), "SIZE") {
		t.Fatalf("FEAT advertises SIZE, which answers 502: %q", lines)
	}
}

func TestTransferPastTheLimitFails(t *testing.T) {
	server, client := net.Pipe()
	defer server.Close()
	go func() {
		_, _ = client.Write([]byte("0123456789"))
		_ = client.Close()
	}()
	_, err := io.ReadAll(&transfer{conn: server, left: 5})
	if !errors.Is(err, errTooLarge) {
		t.Fatalf("err = %v, want errTooLarge", err)
	}
}

func TestTransferAtTheLimitIsWhole(t *testing.T) {
	server, client := net.Pipe()
	defer server.Close()
	go func() {
		_, _ = client.Write([]byte("01234"))
		_ = client.Close()
	}()
	got, err := io.ReadAll(&transfer{conn: server, left: 5})
	if err != nil || string(got) != "01234" {
		t.Fatalf("got %q, %v", got, err)
	}
}

type scriptedConn struct {
	net.Conn
	data []byte
	err  error
}

func (c *scriptedConn) Read(p []byte) (int, error) {
	if len(c.data) > 0 {
		n := copy(p, c.data)
		c.data = c.data[n:]
		return n, nil
	}
	return 0, c.err
}

func (c *scriptedConn) SetReadDeadline(time.Time) error { return nil }

func TestABrokenConnectionAtTheLimitIsNotACleanEnd(t *testing.T) {
	conn := &scriptedConn{data: []byte("01234"), err: io.ErrUnexpectedEOF}
	got, err := io.ReadAll(&transfer{conn: conn, left: 5})
	if !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("err = %v, got %q; want the read error", err, got)
	}
}

func TestANulInAFileNameIsRefused(t *testing.T) {
	_, rec, addr := serve(t, Options{Pass: testPass})
	c := dial(t, addr)
	login(c, "cam")
	data := c.passive()
	defer data.Close()
	c.must(553, c.say("STOR a\x00b.mp4"))
	rec.mu.Lock()
	defer rec.mu.Unlock()
	if len(rec.stored) != 0 || len(rec.files) != 0 {
		t.Fatalf("a file with NUL in its name was stored: %+v", rec.stored)
	}
}

func TestPublicHostMayBeAName(t *testing.T) {
	_, _, addr := serve(t, Options{Pass: testPass, PublicIP: "localhost"})
	c := dial(t, addr)
	login(c, "cam")
	line := c.must(227, c.say("PASV"))
	if !strings.Contains(line, "(127,0,0,1,") {
		t.Fatalf("PASV = %q", line)
	}
}

func TestASessionThatNeverLogsInIsHungUpOn(t *testing.T) {
	_, _, addr := serve(t, Options{Pass: "secret", PreAuthTimeout: 200 * time.Millisecond})
	c := dial(t, addr)
	_ = c.conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	var timeout net.Error
	if _, err := c.r.ReadByte(); err == nil || errors.As(err, &timeout) && timeout.Timeout() {
		t.Fatalf("a session that never logged in is still open: %v", err)
	}
}

func TestALoggedInSessionOutlivesThePreLoginDeadline(t *testing.T) {
	_, _, addr := serve(t, Options{Pass: testPass, PreAuthTimeout: 200 * time.Millisecond})
	c := dial(t, addr)
	login(c, "cam")
	time.Sleep(400 * time.Millisecond)
	c.must(200, c.say("NOOP"))
}

func TestOneAddressPastItsCapIsRefused(t *testing.T) {
	_, _, addr := serve(t, Options{Pass: testPass, MaxConnsPerIP: 1})
	dial(t, addr)
	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if line, err := io.ReadAll(conn); err != nil || len(line) != 0 {
		t.Fatalf("a second connection from one address was greeted: %q %v", line, err)
	}
}

func TestChangingDirectoryNeedsALogin(t *testing.T) {
	_, _, addr := serve(t, Options{Pass: "secret"})
	c := dial(t, addr)
	c.must(530, c.say("CWD /a"))
	c.must(530, c.say("CDUP"))
}

func TestRelativeDirectoryChangesStopGrowing(t *testing.T) {
	_, _, addr := serve(t, Options{Pass: testPass})
	c := dial(t, addr)
	login(c, "cam")
	c.must(250, c.say("CWD "+strings.Repeat("a", lineMax/2)))
	c.must(553, c.say("CWD "+strings.Repeat("b", lineMax/2)))
}
