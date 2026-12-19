package n9mlink

import (
	"context"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/live"
	"github.com/assettrackhq/fleetsight/gateway/internal/rawlog"
	"github.com/assettrackhq/fleetsight/gateway/internal/session"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

// A live session re-requests to get the next key frame, and the recorder's single media
// task slot gets the old socket closed and a second to free before the new order.
func TestN9MLiveReRequestClosesOldMediaAndWaitsForTheSlot(t *testing.T) {
	const ident = "00E4006A50"
	out := sink.New(sink.Options{URL: "http://127.0.0.1:1", Interval: time.Hour})
	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = raw.Close() })
	streams := live.New(live.Options{Dir: t.TempDir()})
	t.Cleanup(func() { _ = streams.Close() })
	sessions := session.New(out, time.Minute, time.Now)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := New(Options{
		Decoder: &decode.Decoder{Loc: time.UTC, Now: time.Now}, Sink: out, Raw: raw,
		Allow:          &admit.Allowlist{Fixed: []string{ident}},
		PreAuthTimeout: 5 * time.Second, SessionIdle: time.Minute, ActivityReport: time.Minute,
		Sessions: sessions, Live: streams,
	})
	srv.liveEvery = 50 * time.Millisecond
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })
	addr := l.Addr().String()

	control, frames := dial(t, addr)
	sendJSON(t, control, fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CONNECT","PARAMETER":{"DSNO":"%s","CHANNEL":4,"PRO":"1.0.6"},"SESSION":"s1"}`, ident))
	if ack := readJSON(t, frames); ack["OPERATION"] != "CONNECT" {
		t.Fatalf("connect ack %v", ack)
	}
	eventually(t, "the recorder session", func() bool { return sessions.Has("n9m", ident) })

	done := make(chan error, 1)
	go func() { done <- srv.Live(context.Background(), ident, 1, false, false) }()

	first := readJSON(t, frames)
	if first["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("first order %v", first)
	}
	p1, _ := first["PARAMETER"].(map[string]any)
	name1, _ := p1["STREAMNAME"].(string)
	if name1 == "" || p1["CHANNEL"] != float64(1) {
		t.Fatalf("first live request %v", p1)
	}
	sendJSON(t, control, `{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":""},"SESSION":"s1"}`)
	if err := <-done; err != nil {
		t.Fatalf("Live: %v", err)
	}

	media, mediaFrames := dial(t, addr)
	sendJSON(t, media, fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CREATESTREAM","PARAMETER":{"STREAMNAME":"%s"},"SESSION":"s1"}`, name1))
	if ack := readJSON(t, mediaFrames); ack["OPERATION"] != "CREATESTREAM" {
		t.Fatalf("media handshake ack %v", ack)
	}

	start := time.Now()
	second := readJSON(t, frames)
	took := time.Since(start)
	if second["OPERATION"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("re-request %v", second)
	}
	p2, _ := second["PARAMETER"].(map[string]any)
	name2, _ := p2["STREAMNAME"].(string)
	if name2 == "" || name2 == name1 {
		t.Fatalf("re-request reused the stream name %q", name2)
	}
	if took < 900*time.Millisecond {
		t.Fatalf("the re-request came after %s, without giving the slot a second to free", took)
	}
	_ = media.SetReadDeadline(time.Now().Add(time.Second))
	if _, err := media.Read(make([]byte, 1)); err == nil {
		t.Fatal("the old media socket was still open when the new request went out")
	}
	if err := srv.Live(context.Background(), ident, 1, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}
