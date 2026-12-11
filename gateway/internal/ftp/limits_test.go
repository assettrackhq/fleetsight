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
	_, rec, addr := serve(t, Options{})
	c := dial(t, addr)
	c.must(230, c.say("USER cam"))
	data := c.passive()
	defer data.Close()
	c.must(553, c.say("STOR .."))
	if len(rec.started) != 0 {
		t.Fatalf("a transfer started for ..: %+v", rec.started)
	}
}

func TestALineWithNoEndClosesTheSession(t *testing.T) {
	_, _, addr := serve(t, Options{})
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
	_, _, addr := serve(t, Options{})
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

func TestPublicHostMayBeAName(t *testing.T) {
	_, _, addr := serve(t, Options{PublicIP: "localhost"})
	c := dial(t, addr)
	c.must(230, c.say("USER cam"))
	line := c.must(227, c.say("PASV"))
	if !strings.Contains(line, "(127,0,0,1,") {
		t.Fatalf("PASV = %q", line)
	}
}
