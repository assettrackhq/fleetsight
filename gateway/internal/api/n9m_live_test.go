// Live video from an N9M recorder: the same POST and HLS directory a JT/T 808 camera
// uses, with the recorder's own media connection carrying raw Annex-B pictures.
package api_test

import (
	"bytes"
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

	"github.com/assettrackhq/routly/gateway/internal/admit"
	"github.com/assettrackhq/routly/gateway/internal/api"
	"github.com/assettrackhq/routly/gateway/internal/decode"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
	"github.com/assettrackhq/routly/gateway/internal/ingest"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/n9mlink"
	"github.com/assettrackhq/routly/gateway/internal/rawlog"
	"github.com/assettrackhq/routly/gateway/internal/session"
	"github.com/assettrackhq/routly/gateway/internal/sink"
)

const (
	n9mIdent     = "00E4006A50"
	n9mToken     = "n9m-token"
	n9mMediaAddr = "media.example:11810"
)

type n9mRig struct {
	api       string
	n9mAddr   string
	mediaAddr string
	liveDir   string
	mediaDir  string
	streams   *live.Server
	n9mSrv    *n9mlink.Server
	sessions  *session.Book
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
		"case \"$*\" in *mjpeg*) printf '\\377\\330\\377\\331'; exit 0;; esac\n" +
		"dir=$(dirname \"$last\")\necho \"$@\" > \"$dir/args\"\n" +
		"cat > \"$dir/fed.h264\"\ntouch \"$last\"\n"
	execstub.Write(t, ffmpeg, script)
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
	mediaDir := t.TempDir()
	n9mSrv := n9mlink.New(n9mlink.Options{
		MediaAddr: n9mMediaAddr, Decoder: dec, Sink: out, Raw: raw, Allow: allow,
		PreAuthTimeout: 2 * time.Second, SessionIdle: time.Minute, ActivityReport: time.Minute,
		Sessions: sessions, Live: streams, CommandWait: 8 * time.Second, MediaDir: mediaDir,
	})
	go func() { _ = n9mSrv.Serve(n9mPort) }()
	t.Cleanup(func() { _ = n9mSrv.Close() })

	cameras := ingest.New(ingest.Options{Decoder: dec, Sink: out, Allow: allow, Sessions: sessions})
	t.Cleanup(func() { _ = cameras.Close() })
	control := httptest.NewServer(api.Handler(api.Options{
		Token: n9mToken, Server: cameras, Sink: out, Live: streams, N9MLive: n9mSrv, N9MRaw: n9mSrv,
		CommandWait: 8 * time.Second, Loc: time.UTC,
	}))
	t.Cleanup(control.Close)

	return &n9mRig{
		api: control.URL, n9mAddr: n9mPort.Addr().String(), mediaAddr: n9mMediaAddr,
		liveDir: liveDir, mediaDir: mediaDir, streams: streams, n9mSrv: n9mSrv, sessions: sessions,
	}
}

type n9mControl struct {
	conn    net.Conn
	frames  *n9m.FrameReader
	session string
}

func dialN9MControl(t *testing.T, r *n9mRig) *n9mControl {
	t.Helper()
	conn, err := net.Dial("tcp", r.n9mAddr)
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
	for range 2 {
		payload, err = frames.Next()
		if err != nil {
			t.Fatal(err)
		}
		if m, err := n9m.Parse(payload); err != nil || m.Kind() != n9m.KindChannelConfig || m.Session != session {
			t.Fatalf("channel config request %q: %v", payload, err)
		}
	}
	// The gateway writes all three frames before it records the link, so reading them does not
	// mean an order can go out yet; the session book saying online does, as on the platform.
	for deadline := time.Now().Add(5 * time.Second); !r.sessions.Has("n9m", n9mIdent); {
		if time.Now().After(deadline) {
			t.Fatal("the recorder answered CONNECT but never came online")
		}
		time.Sleep(time.Millisecond)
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

func n9mRawVideo() []byte {
	out := annexB(0x67, "SPS")
	out = append(out, annexB(0x68, "PPS")...)
	out = append(out, annexB(0x65, "N9M-KEY")...)
	for i := 1; i < 19; i++ {
		out = append(out, annexB(0x41, fmt.Sprintf("N9M-P-%02d", i))...)
	}
	// The splitter hands a unit over only when the next start code arrives.
	return append(out, 0, 0, 0, 1)
}

// n9mMediaFrame wraps one picture in the media frame the recorder sends on a framed
// media connection: a 12-byte N9M header, then a payload with the 0-based camera
// index and key or non-key tag, the picture length as 24-bit little-endian at bytes
// 4..6, filler metadata and the Annex-B picture as its last N bytes.
func n9mMediaFrame(t *testing.T, key bool, annex []byte) []byte {
	t.Helper()
	return n9mMediaFrameForCamera(t, 0, key, annex)
}

func n9mMediaFrameForCamera(t *testing.T, camera byte, key bool, annex []byte) []byte {
	t.Helper()
	tag := []byte{camera, '3', 'd', 'c'}
	if key {
		tag = []byte{camera, '2', 'd', 'c'}
	}
	metadata := make([]byte, 16)
	n := len(annex)
	payload := make([]byte, 0, 7+len(metadata)+n)
	payload = append(payload, tag...)
	payload = append(payload, byte(n), byte(n>>8), byte(n>>16))
	payload = append(payload, metadata...)
	payload = append(payload, annex...)
	frame, err := n9m.AppendFrame(nil, payload)
	if err != nil {
		t.Fatal(err)
	}
	frame[1], frame[2] = 0x02, camera
	return frame
}

func n9mFramedVideo(t *testing.T) []byte {
	t.Helper()
	key := annexB(0x67, "SPS")
	key = append(key, annexB(0x68, "PPS")...)
	key = append(key, annexB(0x65, "N9M-KEY")...)
	out := n9mMediaFrame(t, true, key)
	for i := 1; i < 19; i++ {
		out = append(out, n9mMediaFrame(t, false, annexB(0x41, fmt.Sprintf("N9M-P-%02d", i)))...)
	}
	return out
}

// syntheticN9MHevcCapture builds the N9M H.265 framing without real camera bytes:
// key pictures carry VPS/SPS/PPS/IDR, non-key pictures carry a TRAIL slice, and
// fixed-size 0x00 '4' 'd' 'c' non-picture frames are interleaved.
func syntheticN9MHevcCapture(t *testing.T) []byte {
	t.Helper()
	key := hevcNAL(0x40, "VPS")
	key = append(key, hevcNAL(0x42, "SPS")...)
	key = append(key, hevcNAL(0x44, "PPS")...)
	key = append(key, hevcNAL(0x26, "IDR")...)
	trail := hevcNAL(0x02, "TRAIL")

	out := n9mMediaFrame(t, true, key)
	out = append(out, n9mNonPictureFrame(t)...)
	for i := 0; i < 22; i++ {
		if i == 11 {
			out = append(out, n9mMediaFrame(t, true, key)...)
		} else {
			out = append(out, n9mMediaFrame(t, false, trail)...)
		}
		out = append(out, n9mNonPictureFrame(t)...)
	}
	return out
}

func hevcNAL(header byte, filler string) []byte {
	return append([]byte{0, 0, 0, 1, header, 0x01}, []byte(filler)...)
}

// n9mNonPictureFrame is the capture's fixed 224-byte 0x00 '4' 'd' 'c' payload: tag,
// 24-bit LE length 168, metadata and 168 bytes of non-picture data, in a 0x0200
// N9M frame.
func n9mNonPictureFrame(t *testing.T) []byte {
	t.Helper()
	payload := make([]byte, 0, 224)
	payload = append(payload, 0x00, '4', 'd', 'c')
	payload = append(payload, 168, 0, 0)
	payload = append(payload, bytes.Repeat([]byte{0x11}, 49)...)
	payload = append(payload, bytes.Repeat([]byte{0x22}, 168)...)
	frame, err := n9m.AppendFrame(nil, payload)
	if err != nil {
		t.Fatal(err)
	}
	frame[1], frame[2] = 0x02, 0x00
	return frame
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

// openN9MLiveMedia starts live video on the API, answers the recorder's first
// request and performs the media CREATESTREAM handshake, returning the media socket.
func openN9MLiveMedia(t *testing.T, r *n9mRig) (net.Conn, *n9mControl) {
	t.Helper()
	rec := dialN9MControl(t, r)
	return openN9MChannel(t, r, rec, 1), rec
}

func openN9MChannel(t *testing.T, r *n9mRig, rec *n9mControl, channel int) net.Conn {
	t.Helper()

	type answer struct {
		code int
		body map[string]any
		err  error
	}
	started := make(chan answer, 1)
	go func() {
		code, body, err := postN9MLive(t, r.api, fmt.Sprintf(`{"channel":%d}`, channel))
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
	if p.Channel != n9m.ChannelMask(channel) || p.StreamType != 1 || p.IPAndPort != r.mediaAddr {
		t.Fatalf("live request %+v, want channel %d, main stream type and media at %s", p, channel, r.mediaAddr)
	}
	prefix := fmt.Sprintf("1_%s_%d_", n9mIdent, channel)
	if !strings.HasPrefix(p.StreamName, prefix) || len(p.StreamName) != len(prefix)+6 {
		t.Fatalf("stream name %q is not a library live name with a suffix", p.StreamName)
	}

	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":""},"SESSION":"%s"}`,
		rec.session)))
	got := <-started
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("POST live answered %d %v: %v", got.code, got.body, got.err)
	}

	// The public address asserted above is not routable from the test; dial the
	// listener directly, as the recorder would reach the same host through its NAT.
	media, err := net.Dial("tcp", r.n9mAddr)
	if err != nil {
		t.Fatalf("media connection: %v", err)
	}
	t.Cleanup(func() { _ = media.Close() })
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
	return media
}

func stopN9MLiveAndCheckFed(t *testing.T, r *n9mRig, media net.Conn) {
	t.Helper()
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
	if !strings.HasPrefix(string(fed), "\x00\x00\x00\x01") && !strings.HasPrefix(string(fed), "\x00\x00\x01") {
		t.Fatalf("the writer was not fed Annex-B: %q", string(fed[:min(len(fed), 16)]))
	}
}

func TestN9MLiveStreamsThroughTheSameHLSWriter(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	media, _ := openN9MLiveMedia(t, r)
	if _, err := media.Write(n9mFramedVideo(t)); err != nil {
		t.Fatal(err)
	}
	stopN9MLiveAndCheckFed(t, r, media)
}

// The synthetic N9M H.265 capture's first key picture carries VPS/SPS/PPS/IDR and
// the writer must be started with the HEVC demuxer and hvc1 fMP4 output.
func TestN9MCameraTwoStreamFeedsChannelTwo(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)
	media := openN9MChannel(t, r, rec, 2)

	key := annexB(0x67, "SPS")
	key = append(key, annexB(0x68, "PPS")...)
	key = append(key, annexB(0x65, "CAM2-KEY")...)
	var out []byte
	out = append(out, n9mMediaFrameForCamera(t, 1, true, key)...)
	for i := 1; i < 20; i++ {
		out = append(out, n9mMediaFrameForCamera(t, 1, false, annexB(0x41, fmt.Sprintf("CAM2-P-%02d", i)))...)
	}
	if _, err := media.Write(out); err != nil {
		t.Fatal(err)
	}
	fed := filepath.Join(r.liveDir, n9mIdent, "2", "fed.h264")
	awaitContains(t, fed, "CAM2-KEY")
	if !r.streams.Streaming(n9mIdent, 2) {
		t.Fatal("camera 2's tagged stream did not reach the writer on channel 2")
	}
	if code, body, err := postN9MLive(t, r.api, `{"channel":2,"stop":true}`); err != nil || code != http.StatusOK {
		t.Fatalf("stop channel 2 answered %d %v: %v", code, body, err)
	}
}

// The API's sub flag selects the recorder's STREAMTYPE, defaulting to main like
// the JT/T 1078 path, and a main order displaces a running sub session with the new
// type. A sub order within mainHold only refreshes main and is covered in n9mlink.
func TestN9MLiveStreamTypeAndSwitch(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)

	start := func(body string, wantType int) {
		t.Helper()
		type answer struct {
			code int
			body map[string]any
			err  error
		}
		done := make(chan answer, 1)
		go func() {
			code, out, err := postN9MLive(t, r.api, body)
			done <- answer{code, out, err}
		}()
		request := rec.next(t)
		if request.Operation != n9m.OpRequestAliveVideo {
			t.Fatalf("%s sent %s, want %s", body, request.Operation, n9m.OpRequestAliveVideo)
		}
		var p struct {
			StreamType int `json:"STREAMTYPE"`
		}
		if err := json.Unmarshal(request.Parameter, &p); err != nil {
			t.Fatal(err)
		}
		if p.StreamType != wantType {
			t.Fatalf("%s sent STREAMTYPE %d, want %d", body, p.StreamType, wantType)
		}
		writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
			`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":""},"SESSION":"%s"}`,
			rec.session)))
		got := <-done
		if got.err != nil || got.code != http.StatusOK || got.body["command"] != "REQUESTALIVEVIDEO" {
			t.Fatalf("%s answered %d %v: %v", body, got.code, got.body, got.err)
		}
	}

	start(`{"channel":1,"sub":true}`, 0)
	start(`{"channel":1,"sub":false}`, 1)
	if code, body, err := postN9MLive(t, r.api, `{"channel":1,"stop":true}`); err != nil || code != http.StatusOK {
		t.Fatalf("stop answered %d %v: %v", code, body, err)
	}
}

func TestN9MHevcLiveFeedsTheHevcWriter(t *testing.T) {
	fixture := syntheticN9MHevcCapture(t)
	r := newN9MRig(t)
	media, _ := openN9MLiveMedia(t, r)
	if _, err := media.Write(fixture); err != nil {
		t.Fatal(err)
	}
	args := string(awaitPath(t, filepath.Join(r.liveDir, n9mIdent, "1", "args")))
	for _, want := range []string{"-f hevc ", "-c:v copy", "-tag:v hvc1", "-hls_segment_type fmp4"} {
		if !strings.Contains(args, want) {
			t.Fatalf("ffmpeg args lack %q: %q", want, args)
		}
	}
	if strings.Contains(args, "-f h264 ") {
		t.Fatalf("the H.265 fixture chose the H.264 demuxer: %q", args)
	}
	fed := awaitPath(t, filepath.Join(r.liveDir, n9mIdent, "1", "fed.h264"))
	if !bytes.Contains(fed, []byte{0, 0, 0, 1, 0x40, 0x01}) {
		t.Fatalf("the writer was not fed the synthetic stream's VPS: % x", fed[:min(len(fed), 32)])
	}
	if code, body, err := postN9MLive(t, r.api, `{"channel":1,"stop":true}`); err != nil || code != http.StatusOK {
		t.Fatalf("POST live stop answered %d %v: %v", code, body, err)
	}
}

func TestN9MRawAnnexBLiveStreamsThroughTheSameHLSWriter(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	media, _ := openN9MLiveMedia(t, r)
	if _, err := media.Write(n9mRawVideo()); err != nil {
		t.Fatal(err)
	}
	stopN9MLiveAndCheckFed(t, r, media)
}

// A keepalive start for the channel already streaming changes nothing on the wire: the
// writer keeps its pictures. Another channel starts beside it, gets its own request and
// media, and stopping one channel leaves the other streaming.
func TestN9MLiveChannelsAreIndependent(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	media1, rec := openN9MLiveMedia(t, r)
	if _, err := media1.Write(n9mFramedVideo(t)); err != nil {
		t.Fatal(err)
	}
	fed1 := filepath.Join(r.liveDir, n9mIdent, "1", "fed.h264")
	awaitContains(t, fed1, "N9M-P-18")

	code, body, err := postN9MLive(t, r.api, `{"channel":1}`)
	if err != nil || code != http.StatusOK || body["command"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("same-channel keepalive answered %d %v: %v", code, body, err)
	}
	_ = rec.conn.SetReadDeadline(time.Now().Add(300 * time.Millisecond))
	if payload, err := rec.frames.Next(); err == nil {
		t.Fatalf("same-channel keepalive sent the recorder %s", payload)
	} else if !errors.Is(err, os.ErrDeadlineExceeded) {
		var netErr net.Error
		if !errors.As(err, &netErr) || !netErr.Timeout() {
			t.Fatalf("same-channel keepalive control read failed with %v, want a timeout with no frame", err)
		}
	}
	_ = rec.conn.SetReadDeadline(time.Now().Add(5 * time.Second))

	if _, err := media1.Write(n9mFramedVideo(t)); err != nil {
		t.Fatal(err)
	}
	awaitContains(t, fed1, "N9M-P-18\x00\x00\x00\x01\x67SPS")

	media2 := openN9MChannel(t, r, rec, 2)
	if _, err := media2.Write(n9mFramedVideo(t)); err != nil {
		t.Fatal(err)
	}
	fed2 := filepath.Join(r.liveDir, n9mIdent, "2", "fed.h264")
	awaitContains(t, fed2, "N9M-P-18")
	if !r.streams.Streaming(n9mIdent, 1) || !r.streams.Streaming(n9mIdent, 2) {
		t.Fatalf("streaming after channel 2 start: channel 1 %v, channel 2 %v, want both",
			r.streams.Streaming(n9mIdent, 1), r.streams.Streaming(n9mIdent, 2))
	}

	if code, body, err := postN9MLive(t, r.api, `{"channel":1,"stop":true}`); err != nil || code != http.StatusOK {
		t.Fatalf("stop channel 1 answered %d %v: %v", code, body, err)
	}
	if r.streams.Streaming(n9mIdent, 1) {
		t.Fatal("stopping channel 1 left its writer running")
	}
	if !r.streams.Streaming(n9mIdent, 2) {
		t.Fatal("stopping channel 1 ended channel 2")
	}
	if _, err := media2.Write(n9mFramedVideo(t)); err != nil {
		t.Fatal(err)
	}
	awaitContains(t, fed2, "N9M-P-18\x00\x00\x00\x01\x67SPS")

	if code, body, err := postN9MLive(t, r.api, `{"channel":2,"stop":true}`); err != nil || code != http.StatusOK {
		t.Fatalf("stop channel 2 answered %d %v: %v", code, body, err)
	}
	if r.streams.Streaming(n9mIdent, 2) {
		t.Fatal("stopping channel 2 left its writer running")
	}
}

func TestN9MUnknownMediaStreamIsClosedAndNothingIsFed(t *testing.T) {
	t.Parallel()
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

func TestN9MLiveChannelThreeAndDefault(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)

	type answer struct {
		code int
		body map[string]any
		err  error
	}
	started := make(chan answer, 1)
	go func() {
		code, body, err := postN9MLive(t, r.api, `{"channel":3}`)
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
	}
	if err := json.Unmarshal(request.Parameter, &p); err != nil {
		t.Fatal(err)
	}
	if p.Channel != n9m.ChannelMask(3) || p.Channel != 4 {
		t.Fatalf("channel 3 went out as CHANNEL %d, want bitmask 4", p.Channel)
	}
	if !strings.HasPrefix(p.StreamName, "1_"+n9mIdent+"_3_") || len(p.StreamName) != len("1_"+n9mIdent+"_3_")+6 {
		t.Fatalf("stream name %q is not a live name for channel 3", p.StreamName)
	}
	if p.IPAndPort != r.mediaAddr {
		t.Fatalf("channel 3 media address %q, want %q", p.IPAndPort, r.mediaAddr)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":""},"SESSION":"%s"}`,
		rec.session)))
	got := <-started
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("channel 3 live answered %d %v: %v", got.code, got.body, got.err)
	}
	if code, body, err := postN9MLive(t, r.api, `{"channel":3,"stop":true}`); err != nil || code != http.StatusOK {
		t.Fatalf("stop channel 3 answered %d %v: %v", code, body, err)
	}

	// An omitted channel is the contract's default 1.
	started = make(chan answer, 1)
	go func() {
		code, body, err := postN9MLive(t, r.api, `{}`)
		started <- answer{code, body, err}
	}()
	request = rec.next(t)
	if request.Operation != n9m.OpRequestAliveVideo {
		t.Fatalf("the recorder was sent %s, want %s", request.Operation, n9m.OpRequestAliveVideo)
	}
	if err := json.Unmarshal(request.Parameter, &p); err != nil {
		t.Fatal(err)
	}
	if p.Channel != n9m.ChannelMask(1) || !strings.HasPrefix(p.StreamName, "1_"+n9mIdent+"_1_") {
		t.Fatalf("omitted channel request %+v, want channel 1", p)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":""},"SESSION":"%s"}`,
		rec.session)))
	got = <-started
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("default-channel live answered %d %v: %v", got.code, got.body, got.err)
	}
	if code, body, err := postN9MLive(t, r.api, `{"channel":1,"stop":true}`); err != nil || code != http.StatusOK {
		t.Fatalf("stop default channel answered %d %v: %v", code, body, err)
	}

	for _, body := range []string{`{"channel":0}`, `{"channel":32}`, `{"channel":-1}`} {
		code, out, err := postN9MLive(t, r.api, body)
		if err != nil || code != http.StatusBadRequest || out["code"] != "invalid" {
			t.Fatalf("%s answered %d %v: %v, want 400 invalid", body, code, out, err)
		}
	}
}

func TestN9MTaskFullThenSlotFreeSucceeds(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)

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
	first := rec.next(t)
	if first.Operation != n9m.OpRequestAliveVideo {
		t.Fatalf("first request %s, want %s", first.Operation, n9m.OpRequestAliveVideo)
	}
	var p1 struct {
		StreamName string `json:"STREAMNAME"`
	}
	if err := json.Unmarshal(first.Parameter, &p1); err != nil {
		t.Fatal(err)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":26,"ERRORCAUSE":"TASK FULL"},"SESSION":"%s"}`,
		rec.session)))

	second := rec.next(t)
	if second.Operation != n9m.OpRequestAliveVideo {
		t.Fatalf("retry request %s, want %s", second.Operation, n9m.OpRequestAliveVideo)
	}
	var p2 struct {
		IPAndPort  string `json:"IPANDPORT"`
		StreamName string `json:"STREAMNAME"`
	}
	if err := json.Unmarshal(second.Parameter, &p2); err != nil {
		t.Fatal(err)
	}
	if p2.StreamName == "" || p2.StreamName == p1.StreamName {
		t.Fatalf("TASK FULL retry reused stream name %q", p2.StreamName)
	}
	if p2.IPAndPort != r.mediaAddr {
		t.Fatalf("TASK FULL retry media address %q, want %q", p2.IPAndPort, r.mediaAddr)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":""},"SESSION":"%s"}`,
		rec.session)))
	got := <-started
	if got.err != nil || got.code != http.StatusOK || got.body["command"] != "REQUESTALIVEVIDEO" {
		t.Fatalf("live after TASK FULL answered %d %v: %v", got.code, got.body, got.err)
	}
	if code, body, err := postN9MLive(t, r.api, `{"channel":1,"stop":true}`); err != nil || code != http.StatusOK {
		t.Fatalf("stop answered %d %v: %v", code, body, err)
	}
	if r.streams.Streaming(n9mIdent, 1) {
		t.Fatal("a failed/stopped TASK FULL request left a writer behind")
	}
}

func TestN9MTaskFullExhaustedIsBusy(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)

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
	for attempt := 0; attempt < 3; attempt++ {
		request := rec.next(t)
		if request.Operation != n9m.OpRequestAliveVideo {
			t.Fatalf("attempt %d sent %s, want %s", attempt+1, request.Operation, n9m.OpRequestAliveVideo)
		}
		writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
			`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTALIVEVIDEO","RESPONSE":{"ERRORCODE":26,"ERRORCAUSE":"TASK FULL"},"SESSION":"%s"}`,
			rec.session)))
	}
	got := <-done
	if got.err != nil || got.code != http.StatusConflict || got.body["code"] != "busy" {
		t.Fatalf("exhausted TASK FULL answered %d %v: %v, want 409 busy", got.code, got.body, got.err)
	}
	if r.streams.Streaming(n9mIdent, 1) {
		t.Fatal("exhausted TASK FULL left a writer behind")
	}
}
