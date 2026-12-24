package n9mlink

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/admit"
	"github.com/assettrackhq/routly/gateway/internal/decode"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/rawlog"
	"github.com/assettrackhq/routly/gateway/internal/session"
	"github.com/assettrackhq/routly/gateway/internal/sink"
)

type rawRig struct {
	srv      *Server
	addr     string
	media    string
	streams  *live.Server
	sessions *session.Book
}

func newRawRig(t *testing.T, allow *admit.Allowlist, now func() time.Time) *rawRig {
	t.Helper()
	if allow == nil {
		allow = &admit.Allowlist{Fixed: []string{liveIdent}}
	}
	if now == nil {
		now = time.Now
	}
	platform := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(platform.Close)
	out := sink.New(sink.Options{URL: platform.URL, Interval: time.Hour})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { out.Run(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	raw, err := rawlog.Open("", now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = raw.Close() })
	streams := live.New(live.Options{Dir: t.TempDir()})
	t.Cleanup(func() { _ = streams.Close() })
	sessions := session.New(out, time.Minute, now)
	media := t.TempDir()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := New(Options{
		MediaAddr: liveMediaAddr,
		Decoder:   &decode.Decoder{Loc: time.UTC, Now: now}, Sink: out, Raw: raw,
		Allow:          allow,
		PreAuthTimeout: 5 * time.Second, SessionIdle: time.Minute, ActivityReport: time.Minute,
		Sessions: sessions, Live: streams, CommandWait: 8 * time.Second, MediaDir: media,
		Now: now,
	})
	srv.liveEvery = time.Hour
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })
	return &rawRig{srv: srv, addr: l.Addr().String(), media: media, streams: streams, sessions: sessions}
}

func TestN9MRawCapturesInSameSecondGetDifferentFiles(t *testing.T) {
	fixed := time.Date(2099, 12, 21, 12, 0, 0, 0, time.UTC)
	r := newRawRig(t, nil, func() time.Time { return fixed })
	_, _ = connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")

	first, err := r.srv.Raw(context.Background(), liveIdent, "STORM", "QUERYFILELIST",
		json.RawMessage(`{"STREAMNAME":"probe-a"}`), 0, time.Minute)
	if err != nil {
		t.Fatalf("first Raw: %v", err)
	}
	second, err := r.srv.Raw(context.Background(), liveIdent, "STORM", "QUERYFILELIST",
		json.RawMessage(`{"STREAMNAME":"probe-b"}`), 0, time.Minute)
	if err != nil {
		t.Fatalf("second Raw: %v", err)
	}
	if first.Capture == "" || second.Capture == "" {
		t.Fatalf("capture paths: first %q, second %q", first.Capture, second.Capture)
	}
	if first.Capture == second.Capture {
		t.Fatalf("two captures in one second shared %q", first.Capture)
	}
	wantDir := filepath.Join(r.media, "n9m-probe")
	for _, path := range []string{first.Capture, second.Capture} {
		if filepath.Dir(path) != wantDir {
			t.Fatalf("capture path %q, want under %q", path, wantDir)
		}
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("capture file %q: %v", path, err)
		}
	}
}

func TestN9MRawCapturePathStaysInsideProbeDir(t *testing.T) {
	r := newRawRig(t, &admit.Allowlist{Fixed: []string{"n9m:../../X"}}, nil)
	_, _ = connectLiveRecorder(t, r.addr, r.sessions, "../../X", "s1")

	res, err := r.srv.Raw(context.Background(), "../../X", "STORM", "../EVIL",
		json.RawMessage(`{"STREAMNAME":"probe-traversal"}`), 0, time.Minute)
	if err != nil {
		t.Fatalf("Raw: %v", err)
	}
	probeDir := filepath.Join(r.media, "n9m-probe")
	rel, err := filepath.Rel(probeDir, res.Capture)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		t.Fatalf("capture path %q is outside %q", res.Capture, probeDir)
	}
	base := filepath.Base(res.Capture)
	if strings.ContainsAny(base, `/\`) || strings.Contains(base, "..") {
		t.Fatalf("capture filename %q kept traversal characters", base)
	}
	if !strings.HasPrefix(base, "n9m-X-EVIL-") {
		t.Fatalf("capture filename %q was not built from sanitized ident and operation", base)
	}
	if _, err := os.Stat(res.Capture); err != nil {
		t.Fatalf("capture file %q: %v", res.Capture, err)
	}
}

func TestN9MRawUnclaimedCaptureFileIsRemovedOnExpiry(t *testing.T) {
	t.Parallel()
	r := newRawRig(t, nil, nil)
	_, _ = connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")

	res, err := r.srv.Raw(context.Background(), liveIdent, "STORM", "QUERYFILELIST",
		json.RawMessage(`{"STREAMNAME":"probe-expire"}`), 0, 50*time.Millisecond)
	if err != nil {
		t.Fatalf("Raw: %v", err)
	}
	if _, err := os.Stat(res.Capture); err != nil {
		t.Fatalf("capture file before expiry: %v", err)
	}
	eventually(t, "the unclaimed capture file to be removed", func() bool {
		_, err := os.Stat(res.Capture)
		return os.IsNotExist(err)
	})
}

func TestN9MRawBlocksLiveUntilRawWaitEnds(t *testing.T) {
	t.Parallel()
	r := newRawRig(t, nil, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")

	type outcome struct {
		res RawResult
		err error
	}
	rawDone := make(chan outcome, 1)
	go func() {
		res, err := r.srv.Raw(context.Background(), liveIdent, "STORM", "PING", nil, 300*time.Millisecond, 0)
		rawDone <- outcome{res, err}
	}()
	req := readJSON(t, frames)
	if req["OPERATION"] != "PING" {
		t.Fatalf("raw request %v", req)
	}

	liveDone := make(chan error, 1)
	go func() { liveDone <- r.srv.Live(context.Background(), liveIdent, 1, false, false, false) }()

	next := make(chan map[string]any, 1)
	readErr := make(chan error, 1)
	go func() {
		payload, err := frames.Next()
		if err != nil {
			readErr <- err
			return
		}
		var m map[string]any
		if err := json.Unmarshal(payload, &m); err != nil {
			readErr <- err
			return
		}
		next <- m
	}()
	select {
	case m := <-next:
		t.Fatalf("live order %v arrived while Raw was waiting", m)
	case err := <-readErr:
		t.Fatalf("control read while Raw waited: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	if got := <-rawDone; got.err != nil {
		t.Fatalf("Raw: %v", got.err)
	}
	select {
	case m := <-next:
		if m["OPERATION"] != "REQUESTALIVEVIDEO" {
			t.Fatalf("after Raw, expected live order, got %v", m)
		}
		answerLiveRequest(t, control, "s1", 0, "")
	case err := <-readErr:
		t.Fatalf("control read after Raw: %v", err)
	case <-time.After(2 * time.Second):
		t.Fatal("live order never arrived after Raw finished")
	}
	if err := <-liveDone; err != nil {
		t.Fatalf("Live: %v", err)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}
