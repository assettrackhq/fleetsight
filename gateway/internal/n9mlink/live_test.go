package n9mlink

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/routly/gateway/internal/admit"
	"github.com/assettrackhq/routly/gateway/internal/decode"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/rawlog"
	"github.com/assettrackhq/routly/gateway/internal/session"
	"github.com/assettrackhq/routly/gateway/internal/sink"
)

const (
	liveIdent     = "00E4006A50"
	liveMediaAddr = "media.example:11810"
)

type liveRig struct {
	srv      *Server
	addr     string
	streams  *live.Server
	dir      string
	allow    *admit.Allowlist
	sessions *session.Book
}

func newLiveRig(t *testing.T, every time.Duration, allow *admit.Allowlist) *liveRig {
	t.Helper()
	platform := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(platform.Close)
	out := sink.New(sink.Options{URL: platform.URL, Interval: time.Hour})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { out.Run(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = raw.Close() })
	dir := t.TempDir()
	streams := live.New(live.Options{Dir: dir})
	t.Cleanup(func() { _ = streams.Close() })
	if allow == nil {
		allow = &admit.Allowlist{Fixed: []string{liveIdent}}
	}
	sessions := session.New(out, time.Minute, time.Now)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := New(Options{
		MediaAddr: liveMediaAddr,
		Decoder:   &decode.Decoder{Loc: time.UTC, Now: time.Now}, Sink: out, Raw: raw,
		Allow:          allow,
		PreAuthTimeout: 5 * time.Second, SessionIdle: time.Minute, ActivityReport: time.Minute,
		Sessions: sessions, Live: streams,
	})
	if every > 0 {
		srv.liveEvery = every
	}
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })
	return &liveRig{srv: srv, addr: l.Addr().String(), streams: streams, dir: dir, allow: allow, sessions: sessions}
}

// connectLiveRecorder opens the control link, reads the CONNECT acknowledgement and
// the two CONFIGMODEL GETs the gateway sends on connect: MAIN+TIMEP+DOSD, then AR.
func connectLiveRecorder(t *testing.T, addr string, sessions *session.Book, ident, sessionID string) (net.Conn, *n9m.FrameReader) {
	t.Helper()
	control, frames := dial(t, addr)
	sendJSON(t, control, fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CONNECT","PARAMETER":{"DSNO":"%s","CHANNEL":4,"PRO":"1.0.6"},"SESSION":"%s"}`,
		ident, sessionID))
	if ack := readJSON(t, frames); ack["OPERATION"] != "CONNECT" {
		t.Fatalf("connect ack %v", ack)
	}
	config := readJSON(t, frames)
	if config["MODULE"] != "CONFIGMODEL" || config["OPERATION"] != "GET" || config["SESSION"] != sessionID {
		t.Fatalf("channel config request %v", config)
	}
	p, _ := config["PARAMETER"].(map[string]any)
	mdvr, _ := p["MDVR"].(map[string]any)
	if mdvr["TIMEP"] != "?" || mdvr["MAIN"] != "?" || mdvr["DOSD"] != "?" || len(mdvr) != 3 {
		t.Fatalf("main channel config request %v, want the original TIMEP+MAIN+DOSD placeholders", config)
	}
	arConfig := readJSON(t, frames)
	if arConfig["MODULE"] != "CONFIGMODEL" || arConfig["OPERATION"] != "GET" || arConfig["SESSION"] != sessionID {
		t.Fatalf("AR config request %v", arConfig)
	}
	p, _ = arConfig["PARAMETER"].(map[string]any)
	mdvr, _ = p["MDVR"].(map[string]any)
	if mdvr["AR"] != "?" || len(mdvr) != 1 {
		t.Fatalf("AR config request %v, want a separate AR placeholder", arConfig)
	}
	// The gateway writes all three frames before it records the link, so reading them
	// does not mean an order can go out yet; the session book saying online does, as on
	// the platform.
	eventually(t, "the recorder to come online", func() bool {
		return sessions.Has("n9m", strings.ToUpper(ident))
	})
	return control, frames
}

func answerLiveRequest(t *testing.T, control net.Conn, sessionID string, code int, cause string) {
	t.Helper()
	sendJSON(t, control, fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":%d,"ERRORCAUSE":"%s"},"SESSION":"%s"}`,
		code, cause, sessionID))
}

// startPendingLive starts a live session and answers its request, leaving its stream
// name pending until a media connection claims it.
func startPendingLive(t *testing.T, r *liveRig, control net.Conn, frames *n9m.FrameReader, sessionID string) (name string, done <-chan error) {
	t.Helper()
	finished := make(chan error, 1)
	go func() { finished <- r.srv.Live(context.Background(), liveIdent, 1, false, false, false) }()
	req := readJSON(t, frames)
	if req["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("live request %v", req)
	}
	p, _ := req["PARAMETER"].(map[string]any)
	name, _ = p["STREAMNAME"].(string)
	answerLiveRequest(t, control, sessionID, 0, "")
	if err := <-finished; err != nil {
		t.Fatalf("Live: %v", err)
	}
	return name, finished
}

// n9mMediaPictureFrame wraps one Annex-B picture in the 0x0200 frame a recorder sends
// on a framed media connection: the 12-byte N9M header, then the key or non-key tag,
// the 24-bit little-endian length at bytes 4..6, filler metadata and the Annex-B bytes.
func n9mMediaPictureFrame(t *testing.T, key bool, annex []byte) []byte {
	t.Helper()
	tag := []byte{0x00, '3', 'd', 'c'}
	if key {
		tag = []byte{0x00, '2', 'd', 'c'}
	}
	n := len(annex)
	metadata := make([]byte, 16)
	payload := make([]byte, 0, 7+len(metadata)+n)
	payload = append(payload, tag...)
	payload = append(payload, byte(n), byte(n>>8), byte(n>>16))
	payload = append(payload, metadata...)
	payload = append(payload, annex...)
	frame, err := n9m.AppendFrame(nil, payload)
	if err != nil {
		t.Fatal(err)
	}
	frame[1], frame[2] = 0x02, 0x00
	return frame
}

func openMediaConnection(t *testing.T, addr, name string) net.Conn {
	t.Helper()
	media, mediaFrames := dial(t, addr)
	sendJSON(t, media, fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CREATESTREAM","PARAMETER":{"STREAMNAME":"%s"},"SESSION":"s1"}`, name))
	if ack := readJSON(t, mediaFrames); ack["OPERATION"] != "CREATESTREAM" {
		t.Fatalf("media handshake ack %v", ack)
	}
	return media
}

func startAnsweredLive(t *testing.T, r *liveRig) (net.Conn, *n9m.FrameReader, string) {
	t.Helper()
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	name := startLiveStream(t, r, control, frames, false)
	return control, frames, name
}

// startLiveStream sends one start order for channel 1 on the given stream, checks the
// recorder is asked with the matching STREAMTYPE and answers it.
func startLiveStream(t *testing.T, r *liveRig, control net.Conn, frames *n9m.FrameReader, sub bool) string {
	t.Helper()
	done := make(chan error, 1)
	go func() { done <- r.srv.Live(context.Background(), liveIdent, 1, false, sub, false) }()
	order := readJSON(t, frames)
	if order["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("live order %v", order)
	}
	p, _ := order["PARAMETER"].(map[string]any)
	want := float64(1)
	if sub {
		want = 0
	}
	if p["STREAMTYPE"] != want {
		t.Fatalf("live order sent STREAMTYPE %v, want %v", p["STREAMTYPE"], want)
	}
	name, _ := p["STREAMNAME"].(string)
	answerLiveRequest(t, control, "s1", 0, "")
	if err := <-done; err != nil {
		t.Fatalf("Live sub=%v: %v", sub, err)
	}
	return name
}

// movingClock drives Options.Now so tests can cross mainHold without waiting.
type movingClock struct {
	mu sync.Mutex
	at time.Time
}

func (c *movingClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.at
}

func (c *movingClock) advance(d time.Duration) {
	c.mu.Lock()
	c.at = c.at.Add(d)
	c.mu.Unlock()
}

// n9mKeyPicture is one H.264 key picture with its parameter sets, framed like a
// recorder's media connection. Detection needs the SPS before the writer can open.
func n9mKeyPicture(t *testing.T) []byte {
	return n9mMediaPictureFrame(t, true, append([]byte{
		0, 0, 0, 1, 0x67, 0x42, 0x00, 0x1f,
		0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80,
		0, 0, 0, 1, 0x65,
	}, []byte("key")...))
}

// A live session re-requests to get the next key frame, and the recorder's media
// task slot gets the old socket closed and a second to free before the new order.
func TestN9MLiveReRequestClosesOldMediaAndWaitsForTheSlot(t *testing.T) {
	r := newLiveRig(t, 200*time.Millisecond, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")

	done := make(chan error, 1)
	go func() { done <- r.srv.Live(context.Background(), liveIdent, 1, false, false, false) }()

	first := readJSON(t, frames)
	if first["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("first order %v", first)
	}
	p1, _ := first["PARAMETER"].(map[string]any)
	name1, _ := p1["STREAMNAME"].(string)
	if name1 == "" || p1["CHANNEL"] != float64(1) || p1["IPANDPORT"] != liveMediaAddr {
		t.Fatalf("first live request %v", p1)
	}
	answerLiveRequest(t, control, "s1", 0, "")
	if err := <-done; err != nil {
		t.Fatalf("Live: %v", err)
	}

	media, mediaFrames := dial(t, r.addr)
	sendJSON(t, media, fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CREATESTREAM","PARAMETER":{"STREAMNAME":"%s"},"SESSION":"s1"}`, name1))
	if ack := readJSON(t, mediaFrames); ack["OPERATION"] != "CREATESTREAM" {
		t.Fatalf("media handshake ack %v", ack)
	}

	_ = media.SetReadDeadline(time.Now().Add(3 * time.Second))
	type readEnd struct {
		at  time.Time
		err error
	}
	ended := make(chan readEnd, 1)
	go func() {
		_, err := media.Read(make([]byte, 1))
		ended <- readEnd{at: time.Now(), err: err}
	}()
	var end readEnd
	select {
	case end = <-ended:
	case <-time.After(3 * time.Second):
		t.Fatal("the old media socket was not closed for the re-request")
	}
	if end.err == nil {
		t.Fatal("the old media socket read succeeded")
	}
	var netErr net.Error
	if errors.Is(end.err, os.ErrDeadlineExceeded) || (errors.As(end.err, &netErr) && netErr.Timeout()) {
		t.Fatalf("the old media socket stayed open until the read deadline: %v", end.err)
	}
	if !errors.Is(end.err, io.EOF) && !errors.Is(end.err, syscall.ECONNRESET) {
		t.Fatalf("the old media socket closed with %v, want EOF or reset", end.err)
	}

	second := readJSON(t, frames)
	if second["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("re-request %v", second)
	}
	p2, _ := second["PARAMETER"].(map[string]any)
	name2, _ := p2["STREAMNAME"].(string)
	if name2 == "" || name2 == name1 {
		t.Fatalf("re-request reused the stream name %q", name2)
	}
	if p2["IPANDPORT"] != liveMediaAddr {
		t.Fatalf("re-request told the recorder to dial %v, want %s", p2["IPANDPORT"], liveMediaAddr)
	}
	if took := time.Since(end.at); took < 900*time.Millisecond {
		t.Fatalf("the re-request came %s after the old socket closed, without giving the slot a second to free", took)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// Key pictures keep resetting the wait, so one media connection stays in use even far
// past the no-key timeout.
func TestN9MLiveStreamChangeRestartsWithNewStreamType(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	clock := &movingClock{at: time.Now()}
	r.srv.opts.Now = clock.now
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")

	done := make(chan error, 1)
	go func() { done <- r.srv.Live(context.Background(), liveIdent, 1, false, false, false) }()
	first := readJSON(t, frames)
	if first["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("first order %v", first)
	}
	p1, _ := first["PARAMETER"].(map[string]any)
	if p1["STREAMTYPE"] != float64(1) {
		t.Fatalf("main request sent STREAMTYPE %v, want 1", p1["STREAMTYPE"])
	}
	name1, _ := p1["STREAMNAME"].(string)
	answerLiveRequest(t, control, "s1", 0, "")
	if err := <-done; err != nil {
		t.Fatalf("Live main: %v", err)
	}
	media := openMediaConnection(t, r.addr, name1)
	if _, err := media.Write(n9mKeyPicture(t)); err != nil {
		t.Fatal(err)
	}

	clock.advance(mainHold + time.Second)
	_ = media.SetReadDeadline(time.Now().Add(3 * time.Second))
	type readEnd struct {
		at  time.Time
		err error
	}
	ended := make(chan readEnd, 1)
	go func() {
		_, err := media.Read(make([]byte, 1))
		ended <- readEnd{at: time.Now(), err: err}
	}()

	switched := make(chan error, 1)
	go func() { switched <- r.srv.Live(context.Background(), liveIdent, 1, false, true, false) }()
	second := readJSON(t, frames)
	if second["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("switch order %v", second)
	}
	p2, _ := second["PARAMETER"].(map[string]any)
	if p2["STREAMTYPE"] != float64(0) {
		t.Fatalf("sub request sent STREAMTYPE %v, want 0", p2["STREAMTYPE"])
	}
	name2, _ := p2["STREAMNAME"].(string)
	if name2 == "" || name2 == name1 {
		t.Fatalf("switch reused stream name %q", name2)
	}
	var end readEnd
	select {
	case end = <-ended:
	case <-time.After(3 * time.Second):
		t.Fatal("the old stream's media socket was not closed for the switch")
	}
	if end.err == nil {
		t.Fatal("the old stream's media socket read succeeded after the stream change")
	}
	var netErr net.Error
	if errors.Is(end.err, os.ErrDeadlineExceeded) || (errors.As(end.err, &netErr) && netErr.Timeout()) {
		t.Fatalf("the old stream's media socket stayed open after the stream change: %v", end.err)
	}
	if took := time.Since(end.at); took < 900*time.Millisecond {
		t.Fatalf("the switch request came %s after the old media socket closed, without giving the slot a second to free", took)
	}
	answerLiveRequest(t, control, "s1", 0, "")
	if err := <-switched; err != nil {
		t.Fatalf("Live sub: %v", err)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, true, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// Alternating main and sub keepalives within mainHold keep the main session and do
// not restart its stream or writer.
func TestN9MLiveMainStreamHoldsWhileViewersKeepAlive(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	clock := &movingClock{at: time.Now()}
	r.srv.opts.Now = clock.now
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	startLiveStream(t, r, control, frames, false)

	r.srv.liveMu.Lock()
	original := r.srv.liveSessions[liveKey{liveIdent, 1}]
	r.srv.liveMu.Unlock()
	if original == nil || original.sub {
		t.Fatal("main start did not leave a main session")
	}

	for i := 0; i < 6; i++ {
		clock.advance(2 * time.Second)
		if err := r.srv.Live(context.Background(), liveIdent, 1, false, true, false); err != nil {
			t.Fatalf("sub keepalive: %v", err)
		}
		clock.advance(2 * time.Second)
		if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, false); err != nil {
			t.Fatalf("main keepalive: %v", err)
		}
	}

	r.srv.liveMu.Lock()
	current := r.srv.liveSessions[liveKey{liveIdent, 1}]
	r.srv.liveMu.Unlock()
	if current != original {
		t.Fatal("alternating keepalives restarted the session")
	}
	if current.sub {
		t.Fatal("a sub order displaced the main stream within mainHold")
	}
	if !current.lastMainOrder.Equal(clock.now()) {
		t.Fatalf("lastMainOrder is %v, want the last main order at %v", current.lastMainOrder, clock.now())
	}

	_ = control.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("the recorder received %s while viewers alternated keepalives", payload)
	} else {
		var netErr net.Error
		if !errors.Is(err, os.ErrDeadlineExceeded) && !(errors.As(err, &netErr) && netErr.Timeout()) {
			t.Fatalf("control read after alternating keepalives failed with %v, want no re-request", err)
		}
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// Once no main order has arrived for mainHold, a sub order restarts the channel on sub.
func TestN9MLiveSubOrderAfterMainHoldRestartsOnSub(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	clock := &movingClock{at: time.Now()}
	r.srv.opts.Now = clock.now
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	name1 := startLiveStream(t, r, control, frames, false)

	clock.advance(mainHold + time.Second)
	name2 := startLiveStream(t, r, control, frames, true)
	if name2 == name1 {
		t.Fatalf("sub switch reused stream name %q", name2)
	}
	r.srv.liveMu.Lock()
	sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
	r.srv.liveMu.Unlock()
	if sess == nil || !sess.sub {
		t.Fatal("sub order did not leave a sub session")
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, true, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// A main order always displaces a running sub session immediately.
func TestN9MLiveMainOrderDisplacesSubImmediately(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	clock := &movingClock{at: time.Now()}
	r.srv.opts.Now = clock.now
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	name1 := startLiveStream(t, r, control, frames, true)

	clock.advance(time.Second)
	name2 := startLiveStream(t, r, control, frames, false)
	if name2 == name1 {
		t.Fatalf("main switch reused stream name %q", name2)
	}
	r.srv.liveMu.Lock()
	sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
	r.srv.liveMu.Unlock()
	if sess == nil || sess.sub {
		t.Fatal("main order did not leave a main session")
	}
	if !sess.lastMainOrder.Equal(clock.now()) {
		t.Fatalf("lastMainOrder is %v, want %v", sess.lastMainOrder, clock.now())
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

func TestN9MLiveKeepsOneConnectionWhileKeyPicturesArrive(t *testing.T) {
	r := newLiveRig(t, 100*time.Millisecond, nil)
	control, frames, name := startAnsweredLive(t, r)
	media := openMediaConnection(t, r.addr, name)
	key := n9mKeyPicture(t)
	for i := 0; i < 8; i++ {
		if _, err := media.Write(key); err != nil {
			t.Fatal(err)
		}
		time.Sleep(40 * time.Millisecond)
	}
	_ = control.SetReadDeadline(time.Now().Add(150 * time.Millisecond))
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("the recorder was asked again while key pictures arrived: %s", payload)
	} else {
		var netErr net.Error
		if !errors.Is(err, os.ErrDeadlineExceeded) && !(errors.As(err, &netErr) && netErr.Timeout()) {
			t.Fatalf("control read after key pictures failed with %v, want a timeout with no re-request", err)
		}
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

func TestN9MLiveReRequestsAfterMediaSocketCloses(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	control, frames, name1 := startAnsweredLive(t, r)
	media := openMediaConnection(t, r.addr, name1)
	if _, err := media.Write(n9mKeyPicture(t)); err != nil {
		t.Fatal(err)
	}
	if err := media.Close(); err != nil {
		t.Fatal(err)
	}
	_ = control.SetReadDeadline(time.Now().Add(3 * time.Second))
	second := readJSON(t, frames)
	if second["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("re-request after media close %v", second)
	}
	p2, _ := second["PARAMETER"].(map[string]any)
	name2, _ := p2["STREAMNAME"].(string)
	if name2 == "" || name2 == name1 {
		t.Fatalf("re-request stream name %q, want a fresh name other than %q", name2, name1)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

func TestN9MLiveStopStopsReRequests(t *testing.T) {
	r := newLiveRig(t, 100*time.Millisecond, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")

	done := make(chan error, 1)
	go func() { done <- r.srv.Live(context.Background(), liveIdent, 1, false, false, false) }()
	first := readJSON(t, frames)
	if first["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("first order %v", first)
	}
	answerLiveRequest(t, control, "s1", 0, "")
	if err := <-done; err != nil {
		t.Fatalf("Live: %v", err)
	}
	second := readJSON(t, frames)
	if second["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("re-request %v", second)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}

	_ = control.SetReadDeadline(time.Now().Add(400 * time.Millisecond))
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("the recorder received %s after stop", payload)
	} else {
		var netErr net.Error
		if !errors.Is(err, os.ErrDeadlineExceeded) && !(errors.As(err, &netErr) && netErr.Timeout()) {
			t.Fatalf("control read after stop failed with %v, want a timeout with no frame sent", err)
		}
	}
}

func assertMediaRejected(t *testing.T, r *liveRig, name, sessionID string) {
	t.Helper()
	media, err := net.Dial("tcp", r.addr)
	if err != nil {
		t.Fatal(err)
	}
	defer media.Close()
	sendJSON(t, media, fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CREATESTREAM","PARAMETER":{"STREAMNAME":"%s"},"SESSION":"%s"}`, name, sessionID))
	_ = media.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := media.Read(make([]byte, 1)); err == nil {
		t.Fatal("a refused media connection was answered")
	} else {
		var netErr net.Error
		if errors.Is(err, os.ErrDeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
			t.Fatalf("a refused media connection was kept open: %v", err)
		}
	}
	if r.streams.Streaming(liveIdent, 1) {
		t.Fatal("a refused media connection opened a writer")
	}
	if entries, err := os.ReadDir(r.dir); err != nil || len(entries) != 0 {
		t.Fatalf("a refused media connection got a live directory: %v %v", entries, err)
	}
}

// Three failed re-requests in a row end the loop instead of retrying and logging forever.
func TestN9MReRequestStopsAfterThreeConsecutiveFailures(t *testing.T) {
	r := newLiveRig(t, 50*time.Millisecond, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	done := make(chan error, 1)
	go func() { done <- r.srv.Live(context.Background(), liveIdent, 1, false, false, false) }()
	first := readJSON(t, frames)
	if first["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("first order %v", first)
	}
	answerLiveRequest(t, control, "s1", 0, "")
	if err := <-done; err != nil {
		t.Fatalf("Live: %v", err)
	}
	for attempt := 0; attempt < liveMaxFailures; attempt++ {
		req := readJSON(t, frames)
		if req["OPERATION"] != "REQUESTALIVEVIDEO" {
			t.Fatalf("re-request %d: %v", attempt+1, req)
		}
		answerLiveRequest(t, control, "s1", 1, "refused")
	}
	eventually(t, "the session to stop", func() bool {
		r.srv.liveMu.Lock()
		defer r.srv.liveMu.Unlock()
		return r.srv.liveSessions[liveKey{liveIdent, 1}] == nil
	})
	_ = control.SetReadDeadline(time.Now().Add(300 * time.Millisecond))
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("the recorder received %s after the loop gave up", payload)
	} else {
		var netErr net.Error
		if !errors.Is(err, os.ErrDeadlineExceeded) && !(errors.As(err, &netErr) && netErr.Timeout()) {
			t.Fatalf("control read after loop stop failed with %v, want timeout with no frame", err)
		}
	}
}

// An abandoned viewer sends no stop, so a session with no keepalive ends after the
// idle window: its media socket closes and its writer ends.
func TestN9MLiveEndsAfterIdleWindowWithoutKeepalive(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	r.srv.liveIdle = 300 * time.Millisecond
	control, frames, name := startAnsweredLive(t, r)
	media := openMediaConnection(t, r.addr, name)
	if _, err := media.Write(n9mKeyPicture(t)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the live writer to open", func() bool {
		return r.streams.Streaming(liveIdent, 1)
	})

	_ = media.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := media.Read(make([]byte, 1)); err == nil {
		t.Fatal("the idle media socket stayed open")
	} else if errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("the idle media socket stayed open until the read deadline: %v", err)
	}
	eventually(t, "the idle session to end", func() bool {
		r.srv.liveMu.Lock()
		sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
		r.srv.liveMu.Unlock()
		return sess == nil && !r.streams.Streaming(liveIdent, 1)
	})

	done := make(chan error, 1)
	go func() { done <- r.srv.Live(context.Background(), liveIdent, 2, false, false, false) }()
	req := readJSON(t, frames)
	if req["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("second channel request after idle end %v", req)
	}
	answerLiveRequest(t, control, "s1", 0, "")
	if err := <-done; err != nil {
		t.Fatalf("second channel after idle end: %v", err)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 2, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// Same-channel keepalive starts refresh the last order, so the session stays alive well
// past the idle window.
func TestN9MLiveKeepalivesKeepSessionPastIdleWindow(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	const idleFor = 25 * time.Millisecond
	r.srv.liveIdle = idleFor
	clock := &movingClock{at: time.Now()}
	r.srv.opts.Now = clock.now
	_, _, name := startAnsweredLive(t, r)
	media := openMediaConnection(t, r.addr, name)
	if _, err := media.Write(n9mKeyPicture(t)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the live writer to open", func() bool {
		return r.streams.Streaming(liveIdent, 1)
	})
	r.srv.liveMu.Lock()
	original := r.srv.liveSessions[liveKey{liveIdent, 1}]
	r.srv.liveMu.Unlock()
	if original == nil {
		t.Fatal("live start left no session")
	}

	// Advance injected time by less than one idle window per keepalive while real
	// time crosses several windows, so the idle timer fires between keepalives.
	const (
		step   = 5 * time.Millisecond
		rounds = 30
	)
	start := clock.now()
	for i := 0; i < rounds; i++ {
		time.Sleep(step)
		clock.advance(step)
		if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, false); err != nil {
			t.Fatalf("keepalive %d: %v", i, err)
		}
	}
	if elapsed := clock.now().Sub(start); elapsed <= idleFor {
		t.Fatalf("keepalives covered %s of injected time, want past the %s idle window", elapsed, idleFor)
	}
	r.srv.liveMu.Lock()
	session := r.srv.liveSessions[liveKey{liveIdent, 1}]
	r.srv.liveMu.Unlock()
	if session != original {
		t.Fatal("keepalives ended or restarted the session")
	}
	if !r.streams.Streaming(liveIdent, 1) {
		t.Fatal("keepalives ended the writer")
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
	if r.streams.Streaming(liveIdent, 1) {
		t.Fatal("stop left the writer running")
	}
}

func TestN9MMediaForDisallowedIdentIsRejected(t *testing.T) {
	path := filepath.Join(t.TempDir(), "allow.txt")
	if err := os.WriteFile(path, []byte(liveIdent+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	allow := &admit.Allowlist{Path: path}
	r := newLiveRig(t, time.Hour, allow)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	name, _ := startPendingLive(t, r, control, frames, "s1")

	if err := os.WriteFile(path, []byte("0000000000\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	// The allowlist re-reads a changed file at most once a second; wait for it to see
	// the recorder is no longer listed before offering the still-pending stream name.
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) && allow.AllowsN9M(liveIdent) {
		time.Sleep(50 * time.Millisecond)
	}
	if allow.AllowsN9M(liveIdent) {
		t.Fatal("the allowlist never dropped the recorder")
	}
	assertMediaRejected(t, r, name, "s1")
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

func TestN9MMediaForOfflineRecorderIsRejected(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	name, _ := startPendingLive(t, r, control, frames, "s1")
	r.srv.liveMu.Lock()
	delete(r.srv.links, liveIdent)
	r.srv.liveMu.Unlock()

	assertMediaRejected(t, r, name, "s1")
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

func TestN9MChannelConfigRequestsMainAndSub(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	control, frames := dial(t, r.addr)
	sendJSON(t, control, `{"MODULE":"CERTIFICATE","OPERATION":"CONNECT","PARAMETER":{"DSNO":"00E4006A50","CHANNEL":4,"PRO":"1.0.6"},"SESSION":"s1"}`)
	if ack := readJSON(t, frames); ack["OPERATION"] != "CONNECT" {
		t.Fatalf("connect ack %v", ack)
	}
	config := readJSON(t, frames)
	if config["MODULE"] != "CONFIGMODEL" || config["OPERATION"] != "GET" {
		t.Fatalf("channel config request %v", config)
	}
	p, _ := config["PARAMETER"].(map[string]any)
	mdvr, _ := p["MDVR"].(map[string]any)
	if mdvr["TIMEP"] != "?" || mdvr["MAIN"] != "?" || mdvr["DOSD"] != "?" || len(mdvr) != 3 {
		t.Fatalf("channel config request %v, want the original TIMEP+MAIN+DOSD placeholders", config)
	}
	arConfig := readJSON(t, frames)
	if arConfig["MODULE"] != "CONFIGMODEL" || arConfig["OPERATION"] != "GET" {
		t.Fatalf("AR config request %v", arConfig)
	}
	p, _ = arConfig["PARAMETER"].(map[string]any)
	mdvr, _ = p["MDVR"].(map[string]any)
	if mdvr["AR"] != "?" || len(mdvr) != 1 {
		t.Fatalf("AR config request %v, want a separate AR placeholder", arConfig)
	}
}

// Real MAIN entries repeat LCN 1 for several cameras, so rates must follow the
// channel's position in the array; sub rates come from AR.VEC, and a switch between
// streams takes the new stream's rate.
func TestN9MLiveClockFollowsRequestedStreamFPS(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	clock := &movingClock{at: time.Now()}
	r.srv.opts.Now = clock.now
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendJSON(t, control, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"MAIN":[{"LCN":1,"FR":25},{"LCN":1,"FR":25}],"AR":{"VEC":[{"LCN":1,"FR":10},{"LCN":2,"FR":15}]}}},"SESSION":"s1"}`)

	eventually(t, "the channel config answer", func() bool {
		r.srv.liveMu.Lock()
		ln := r.srv.links[liveIdent]
		r.srv.liveMu.Unlock()
		return ln != nil &&
			ln.fpsForStream(1, false) == 25 &&
			ln.fpsForStream(2, false) == 25 &&
			ln.fpsForStream(1, true) == 10 &&
			ln.fpsForStream(2, true) == 15
	})

	startLiveStream(t, r, control, frames, false)
	clockFPS := func() float64 {
		r.srv.liveMu.Lock()
		defer r.srv.liveMu.Unlock()
		sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
		if sess == nil {
			return 0
		}
		return sess.clock.FPS
	}
	if fps := clockFPS(); fps != 25 {
		t.Fatalf("main clock uses %v fps, want 25", fps)
	}

	clock.advance(mainHold + time.Second)
	startLiveStream(t, r, control, frames, true)
	if fps := clockFPS(); fps != 10 {
		t.Fatalf("sub clock uses %v fps, want 10", fps)
	}

	startLiveStream(t, r, control, frames, false)
	if fps := clockFPS(); fps != 25 {
		t.Fatalf("main clock after switch uses %v fps, want 25", fps)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

func TestN9MConfigAnswerUpdatesSessionForItsStream(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	startLiveStream(t, r, control, frames, true)

	sendJSON(t, control, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"MAIN":[{"LCN":1,"FR":25}],"AR":{"VEC":[{"LCN":1,"FR":10}]}}},"SESSION":"s1"}`)
	eventually(t, "the sub session to take the sub rate", func() bool {
		r.srv.liveMu.Lock()
		defer r.srv.liveMu.Unlock()
		sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
		return sess != nil && sess.clock.FPS == 10
	})
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, true, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

func TestN9MSubFPSFallsBackToMainWhenUnknown(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendJSON(t, control, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"MAIN":[{"LCN":1,"FR":25}]}},"SESSION":"s1"}`)
	eventually(t, "the channel config answer", func() bool {
		r.srv.liveMu.Lock()
		ln := r.srv.links[liveIdent]
		r.srv.liveMu.Unlock()
		return ln != nil && ln.fpsForStream(1, false) == 25
	})
	startLiveStream(t, r, control, frames, true)
	r.srv.liveMu.Lock()
	sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
	fps := 0.0
	if sess != nil {
		fps = sess.clock.FPS
	}
	r.srv.liveMu.Unlock()
	if fps != 25 {
		t.Fatalf("sub clock uses %v fps when AR.VEC is unknown, want the main rate 25", fps)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, true, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// The console keepalives a stream every 25 s, so the main hold must outlast that:
// a sub keepalive arriving 25 s after a main order must not flip the channel.
func TestN9MLiveMainHoldOutlastsConsoleKeepalive(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	clock := &movingClock{at: time.Now()}
	r.srv.opts.Now = clock.now
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	startLiveStream(t, r, control, frames, false)

	r.srv.liveMu.Lock()
	original := r.srv.liveSessions[liveKey{liveIdent, 1}]
	r.srv.liveMu.Unlock()
	for i := 0; i < 3; i++ {
		clock.advance(25 * time.Second)
		if err := r.srv.Live(context.Background(), liveIdent, 1, false, true, false); err != nil {
			t.Fatalf("sub keepalive %d: %v", i, err)
		}
		r.srv.liveMu.Lock()
		current := r.srv.liveSessions[liveKey{liveIdent, 1}]
		r.srv.liveMu.Unlock()
		if current != original || current.sub {
			t.Fatalf("sub keepalive %d restarted the main session after the 25 s keepalive interval", i)
		}
		clock.advance(25 * time.Second)
		if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, false); err != nil {
			t.Fatalf("main keepalive %d: %v", i, err)
		}
	}
	_ = control.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("the recorder received %s while viewers kept the main stream alive", payload)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

func TestN9MLiveClockUsesConfiguredChannelFPS(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendJSON(t, control, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"MAIN":[{"LCN":1,"FR":25}]}},"SESSION":"s1"}`)

	eventually(t, "the channel config answer", func() bool {
		r.srv.liveMu.Lock()
		ln := r.srv.links[liveIdent]
		r.srv.liveMu.Unlock()
		return ln != nil && ln.fpsFor(1) == 25
	})
	done := make(chan error, 1)
	go func() { done <- r.srv.Live(context.Background(), liveIdent, 1, false, false, false) }()
	req := readJSON(t, frames)
	if req["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("live request %v", req)
	}
	answerLiveRequest(t, control, "s1", 0, "")
	if err := <-done; err != nil {
		t.Fatalf("Live: %v", err)
	}
	r.srv.liveMu.Lock()
	sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
	fps := 0.0
	if sess != nil {
		fps = sess.clock.FPS
	}
	r.srv.liveMu.Unlock()
	if fps != 25 {
		t.Fatalf("live clock uses %v fps, want the configured 25", fps)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// A media connection is bound to the live session that issued its name, not merely to
// a string that looks like one.
func TestN9MMediaWithWrongSessionIsRejected(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	name, _ := startPendingLive(t, r, control, frames, "s1")
	assertMediaRejected(t, r, name, "other-session")
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
	if !strings.HasPrefix(name, "1_"+liveIdent+"_1_") {
		t.Fatalf("stream name %q is not a live name", name)
	}
}
