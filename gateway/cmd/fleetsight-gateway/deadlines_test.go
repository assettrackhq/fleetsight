package main

import (
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/config"
)

// A body that stops arriving ends the request at the read deadline.
func TestWithDeadlinesCutsAStalledBody(t *testing.T) {
	read := make(chan error, 2)
	srv := httptest.NewServer(withDeadlines(300*time.Millisecond, time.Second, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, err := io.Copy(io.Discard, r.Body)
		read <- err
	})))
	defer srv.Close()

	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_, _ = conn.Write([]byte("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nabc"))
	select {
	case err := <-read:
		if err == nil {
			t.Fatal("a body that never finished read as complete")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a stalled body held the handler past its read deadline")
	}
}

func TestListenersCarryTheConfiguredTimeouts(t *testing.T) {
	cfg := config.Config{
		APIAddr: "a", UploadAddr: "u", APIReadTimeout: 3 * time.Second, APIWriteTimeout: 4 * time.Second,
		HTTPIdleTimeout: 5 * time.Second, UploadReadTimeout: 6 * time.Second,
	}
	api := newAPIServer(cfg, http.NotFoundHandler())
	if api.ReadTimeout != 3*time.Second || api.WriteTimeout != 4*time.Second || api.IdleTimeout != 5*time.Second || api.ReadHeaderTimeout == 0 {
		t.Fatalf("the API server ignores its timeouts: %+v", api)
	}
	up := newUploadServer(cfg, http.NotFoundHandler())
	if up.IdleTimeout != 5*time.Second || up.ReadHeaderTimeout == 0 || up.ReadTimeout != 0 || up.WriteTimeout != 0 {
		t.Fatalf("the upload server needs an idle timeout and per-request body deadlines: %+v", up)
	}
}
