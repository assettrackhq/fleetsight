// Live video from an N9M recorder: the same POST and HLS directory a JT/T 808 camera
// uses, with the recorder's own media connection carrying raw Annex-B pictures.
package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/api"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/ingest"
	"github.com/assettrackhq/fleetsight/gateway/internal/live"
	"github.com/assettrackhq/fleetsight/gateway/internal/n9mlink"
	"github.com/assettrackhq/fleetsight/gateway/internal/rawlog"
	"github.com/assettrackhq/fleetsight/gateway/internal/session"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

const (
	n9mIdent = "00E4006A50"
	n9mToken = "n9m-token"
)

type n9mRig struct {
	api     string
	n9mAddr string
	liveDir string
	streams *live.Server
}

func newN9MRig(t *testing.T) *n9mRig {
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
	allow := &admit.Allowlist{Fixed: []string{n9mIdent}}
	sessions := session.New(out, time.Minute, time.Now)
	dec := &decode.Decoder{Loc: time.UTC, Now: time.Now}

	liveDir := t.TempDir()
	ffmpeg := filepath.Join(t.TempDir(), "ffmpeg")
	script := "#!/bin/sh\nfor a in \"$@\"; do last=\"$a\"; done\n" +
		"dir=$(dirname \"$last\")\necho \"$@\" > \"$dir/args\"\n" +
		"cat > \"$dir/fed.h264\"\ntouch \"$last\"\n"
	if err := os.WriteFile(ffmpeg, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	streams := live.New(live.Options{Dir: liveDir, FFmpeg: ffmpeg, Linger: time.Millisecond})
	livePort, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = streams.Serve(livePort) }()
	t.Cleanup(func() { _ = streams.Close() })

	n9mPort, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	n9mSrv := n9mlink.New(n9mlink.Options{
		Decoder: dec, Sink: out, Raw: raw, Allow: allow,
		PreAuthTimeout: 2 * time.Second, SessionIdle: time.Minute, ActivityReport: time.Minute,
		Sessions: sessions, Live: streams, CommandWait: 2 * time.Second,
	})
	go func() { _ = n9mSrv.Serve(n9mPort) }()
	t.Cleanup(func() { _ = n9mSrv.Close() })

	cameras := ingest.New(ingest.Options{Decoder: dec, Sink: out, Allow: allow, Sessions: sessions})
	t.Cleanup(func() { _ = cameras.Close() })
	control := httptest.NewServer(api.Handler(api.Options{
		Token: n9mToken, Server: cameras, Sink: out, Live: streams, N9MLive: n9mSrv,
		CommandWait: 2 * time.Second, Loc: time.UTC,
	}))
	t.Cleanup(control.Close)

	return &n9mRig{api: control.URL, n9mAddr: n9mPort.Addr().String(), liveDir: liveDir, streams: streams}
}

type n9mControl struct {
	conn    net.Conn
	frames  *n9m.FrameReader
	session string
}

func dialN9MControl(t *testing.T, addr string) *n9mControl {
	t.Helper()
	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	session := "0123456789abcdef0123456789abcdef"
	writeN9MFrame(t, conn, []byte(fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CONNECT","PARAMETER":{"DSNO":"%s","CHANNEL":4,"PRO":"1.0.6"},"SESSION":"%s"}`,
		n9mIdent, session)))
	frames := n9m.NewFrameReader(conn)
	payload, err := frames.Next()
	if err != nil {
		t.Fatal(err)
	}
	m, err := n9m.Parse(payload)
	if err != nil || m.Operation != n9m.OpConnect {
		t.Fatalf("connect answer %q: %v", payload, err)
	}
	return &n9mControl{conn: conn, frames: frames, session: session}
}

func (c *n9mControl) next(t *testing.T) *n9m.Message {
	t.Helper()
	_ = c.conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	payload, err := c.frames.Next()
	if err != nil {
		t.Fatal(err)
	}
	m, err := n9m.Parse(payload)
	if err != nil {
		t.Fatalf("control message %q: %v", payload, err)
	}
	return m
}

func writeN9MFrame(t *testing.T, conn net.Conn, payload []byte) {
	t.Helper()
	frame, err := n9m.AppendFrame(nil, payload)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Write(frame); err != nil {
		t.Fatal(err)
	}
}

func postN9MLive(t *testing.T, apiURL, body string) (int, map[string]any, error) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, apiURL+"/v1/devices/"+n9mIdent+"/live", strings.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+n9mToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	var out map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return resp.StatusCode, nil, err
	}
	return resp.StatusCode, out, nil
}

func annexB(header byte, marker string) []byte {
	return append([]byte{0, 0, 0, 1, header}, []byte(marker)...)
}

func n9mVideo() []byte {
	out := annexB(0x67, "SPS")
	out = append(out, annexB(0x68, "PPS")...)
	out = append(out, annexB(0x65, "N9M-KEY")...)
	for i := 1; i < 19; i++ {
		out = append(out, annexB(0x41, fmt.Sprintf("N9M-P-%02d", i))...)
	}
	// The splitter hands a unit over only when the next start code arrives.
	return append(out, 0, 0, 0, 1)
}

func awaitPath(t *testing.T, path string) []byte {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if b, err := os.ReadFile(path); err == nil && len(b) > 0 {
			return b
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("nothing arrived at %s", path)
	return nil
}

func awaitContains(t *testing.T, path, want string) []byte {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	var last []byte
	for time.Now().Before(deadline) {
		if b, err := os.ReadFile(path); err == nil {
			last = b
			if strings.Contains(string(b), want) {
				return b
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("%s never contained %q: %q", path, want, string(last))
	return nil
}

func TestN9MLiveStreamsThroughTheSameHLSWriter(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r.n9mAddr)

	type answer struct {
		code int
		body map[string]any
		err  error
	}
	started := make(chan answer, 1)
	go func() {
		code, body, err := postN9MLive(t, r.api, `{"channel":1}`)
		started <- answer{code, body, err}
	}()

	request := rec.next(t)
	if request.Operation != n9m.OpRequestAliveVideo {
		t.Fatalf("the recorder was sent %s, want %s", request.Operation, n9m.OpRequestAliveVideo)
	}
	var p struct {
		Channel    int    `json:"CHANNEL"`
		IPAndPort  string `json:"IPANDPORT"`
		StreamName string `json:"STREAMNAME"`
		StreamType int    `json:"STREAMTYPE"`
	}
	if err := json.Unmarshal(request.Parameter, &p); err != nil {
		t.Fatal(err)
	}
	if p.Channel != n9m.ChannelMask(1) || p.StreamType != 0 || p.IPAndPort != r.n9mAddr {
		t.Fatalf("live request %+v, want channel mask 1, live stream type and media at %s", p, r.n9mAddr)
	}
	if !strings.HasPrefix(p.StreamName, "1_"+n9mIdent+"_1_") || len(p.StreamName) != len("1_"+n9mIdent+"_1_")+6 {
		t.Fatalf("stream name %q is not a library live name with a suffix", p.StreamName)
	}

	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":""},"SESSION":"%s"}`,
		rec.session)))
	got := <-started
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("POST live answered %d %v: %v", got.code, got.body, got.err)
	}

	media, err := net.Dial("tcp", p.IPAndPort)
	if err != nil {
		t.Fatalf("media connection: %v", err)
	}
	defer media.Close()
	writeN9MFrame(t, media, []byte(fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CREATESTREAM","PARAMETER":{"STREAMNAME":"%s"},"SESSION":"%s"}`,
		p.StreamName, rec.session)))
	frames := n9m.NewFrameReader(media)
	ackPayload, err := frames.Next()
	if err != nil {
		t.Fatalf("no CREATESTREAM answer: %v", err)
	}
	ack, err := n9m.Parse(ackPayload)
	if err != nil || ack.Operation != n9m.OpCreateStream {
		t.Fatalf("handshake answer %q: %v", ackPayload, err)
	}
	res, err := ack.Result()
	if err != nil || res == nil || res.ErrorCode != 0 || res.StreamName != p.StreamName {
		t.Fatalf("handshake answer %+v: %v", res, err)
	}
	if _, err := media.Write(n9mVideo()); err != nil {
		t.Fatal(err)
	}

	argsPath := filepath.Join(r.liveDir, n9mIdent, "1", "args")
	awaitPath(t, argsPath)
	if !r.streams.Streaming(n9mIdent, 1) {
		t.Fatal("the media server has no stream for the recorder's channel")
	}
	time.Sleep(100 * time.Millisecond) // let the last pictures already on the socket arrive

	code, stopBody, err := postN9MLive(t, r.api, `{"channel":1,"stop":true}`)
	if err != nil || code != http.StatusOK {
		t.Fatalf("POST live stop answered %d %v: %v", code, stopBody, err)
	}
	_ = media.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := media.Read(make([]byte, 1)); err == nil || errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("the media socket stayed open after stop: %v", err)
	}
	fed := awaitContains(t, filepath.Join(r.liveDir, n9mIdent, "1", "fed.h264"), "N9M-P-18")
	if !strings.Contains(string(fed), "N9M-KEY") || !strings.Contains(string(fed), "SPS") || !strings.Contains(string(fed), "PPS") {
		t.Fatalf("the HLS writer was not fed the parameter sets and key frame: %q", string(fed[:min(len(fed), 120)]))
	}
	if !strings.HasPrefix(string(fed), "\x00\x00\x01") {
		t.Fatalf("the writer was not fed Annex-B: %q", string(fed[:min(len(fed), 16)]))
	}
}

func TestN9MUnknownMediaStreamIsClosedAndNothingIsFed(t *testing.T) {
	r := newN9MRig(t)
	conn, err := net.Dial("tcp", r.n9mAddr)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	writeN9MFrame(t, conn, []byte(
		`{"MODULE":"CERTIFICATE","OPERATION":"CREATESTREAM","PARAMETER":{"STREAMNAME":"1_00E4006A50_1_unknown"},"SESSION":"s"}`))
	start := time.Now()
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := conn.Read(make([]byte, 1)); err == nil || errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("an unknown media stream was kept: %v", err)
	}
	if took := time.Since(start); took > time.Second {
		t.Fatalf("an unknown media stream was held for %s instead of closed", took)
	}
	time.Sleep(100 * time.Millisecond)
	if entries, err := os.ReadDir(r.liveDir); err != nil || len(entries) != 0 {
		t.Fatalf("an unknown media stream got a live directory: %v %v", entries, err)
	}
	if r.streams.Streaming(n9mIdent, 1) {
		t.Fatal("an unknown media stream opened a writer")
	}
}

func TestN9MTaskFullIsReportedAsARefusal(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r.n9mAddr)

	done := make(chan struct {
		code int
		body map[string]any
		err  error
	}, 1)
	go func() {
		code, body, err := postN9MLive(t, r.api, `{"channel":1}`)
		done <- struct {
			code int
			body map[string]any
			err  error
		}{code, body, err}
	}()
	_ = rec.next(t)
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":26,"ERRORCAUSE":"TASK FULL"},"SESSION":"%s"}`,
		rec.session)))
	got := <-done
	if got.err != nil || got.code != http.StatusBadGateway {
		t.Fatalf("a TASK FULL answer became %d %v: %v", got.code, got.body, got.err)
	}
	if got.body["code"] != "refused" {
		t.Fatalf("refusal body %v", got.body)
	}
	msg, _ := got.body["error"].(string)
	if !strings.Contains(msg, "TASK FULL") || !strings.Contains(msg, "26") {
		t.Fatalf("refusal error %q does not say TASK FULL 26", msg)
	}
}
