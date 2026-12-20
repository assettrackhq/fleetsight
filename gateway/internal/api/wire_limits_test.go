package api_test

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/terminal"

	"github.com/assettrackhq/fleetsight/gateway/internal/api"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/ingest"
	"github.com/assettrackhq/fleetsight/gateway/internal/live"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"github.com/assettrackhq/fleetsight/gateway/internal/pull"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

func TestSetParamsRefusesTextPastTheWireWidth(t *testing.T) {
	r := setup(t)
	body := `{"params":[{"id":19,"text":"` + strings.Repeat("x", 256) + `"}]}`
	code, out := r.post(t, "/params", body)
	if code != http.StatusBadRequest {
		t.Fatalf("a text parameter of 256 bytes answered %d: %v", code, out)
	}
	if r.cam.body(jt808.MsgSetParams) != nil {
		t.Fatal("the camera was sent a truncated parameter")
	}
}

func TestTalkIsHeldOffByACardPull(t *testing.T) {
	r := setup(t)
	r.live.ArmPull(ident, 1, live.Arm{RequestID: "req-talk"})

	code, out := r.post(t, "/talk", `{"channel":1}`)
	if code != http.StatusConflict {
		t.Errorf("/talk on a pulled channel answered %d: %v", code, out)
	}
	if r.cam.body(jt808.MsgLiveVideo) != nil {
		t.Fatal("a talk order reached the camera during a card pull")
	}
	if code, out := r.post(t, "/talk", `{"channel":1,"stop":true}`); code != http.StatusOK {
		t.Errorf("hanging up during a card pull answered %d: %v", code, out)
	}
}

func TestUploadFromCardRefusesStringsPastTheWireWidth(t *testing.T) {
	r := setup(t)
	long := strings.Repeat("x", 256)
	cases := []struct{ name, fields string }{
		{"host", `"host":"` + long + `","port":21`},
		{"user", `"host":"ftp.example","port":21,"user":"` + long + `"`},
		{"pass", `"host":"ftp.example","port":21,"pass":"` + long + `"`},
		{"path", `"host":"ftp.example","port":21,"path":"` + long + `"`},
		{"requestId", `"host":"ftp.example","port":21,"requestId":"` + strings.Repeat("r", 255) + `"`},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			code, out := r.post(t, "/sd/upload", `{"channel":1,`+cardWindow+`,`+c.fields+`}`)
			if code != http.StatusBadRequest {
				t.Fatalf("%s past 255 bytes answered %d: %v", c.name, code, out)
			}
			if r.cam.body(jt808.MsgFTPUpload) != nil {
				t.Fatalf("the camera was sent a truncated %s", c.name)
			}
		})
	}
}

func TestOversizedCommandBodiesAreRefusedAsInvalid(t *testing.T) {
	r := setup(t)
	// The zone question the gateway sends on connect is also 0x8300; clear it so what is
	// checked below is only what this request sent.
	waitFor(t, func() bool { return r.cam.body(jt808.MsgTextMessage) != nil })
	r.cam.mu.Lock()
	delete(r.cam.got, jt808.MsgTextMessage)
	r.cam.mu.Unlock()
	var ids strings.Builder
	ids.WriteString(`{"ids":[`)
	for i := range 256 {
		if i > 0 {
			ids.WriteByte(',')
		}
		ids.WriteString("1")
	}
	ids.WriteString(`]}`)
	var params strings.Builder
	params.WriteString(`{"params":[`)
	for i := range 256 {
		if i > 0 {
			params.WriteByte(',')
		}
		params.WriteString(`{"id":1,"byte":1}`)
	}
	params.WriteString(`]}`)
	cases := []struct {
		path  string
		body  string
		msgID jt808.MsgID
	}{
		{"/message", `{"text":"` + strings.Repeat("x", 1100) + `"}`, jt808.MsgTextMessage},
		{"/params/query", ids.String(), jt808.MsgQuerySomeParams},
		{"/params", params.String(), jt808.MsgSetParams},
	}
	for _, c := range cases {
		code, out := r.post(t, c.path, c.body)
		if code != http.StatusBadRequest {
			t.Errorf("%s with an oversized body answered %d: %v", c.path, code, out)
		}
		if r.cam.body(c.msgID) != nil {
			t.Errorf("%s sent an oversized body to the camera", c.path)
		}
	}
}

func TestAttachmentsRefusesIDsPastTheirWireWidthsAndYears(t *testing.T) {
	r := setup(t)
	cases := []struct {
		name string
		body string
	}{
		{"alarmNo", `{"alarmNo":"` + strings.Repeat("a", 33) + `","terminalId":"t","time":"2026-12-09 10:00:00","serial":1,"count":1}`},
		{"terminalId", `{"alarmNo":"a","terminalId":"` + strings.Repeat("t", 8) + `","time":"2026-12-09 10:00:00","serial":1,"count":1}`},
		{"year", `{"alarmNo":"a","terminalId":"t","time":"2100-01-01 00:00:00","serial":1,"count":1}`},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			code, out := r.post(t, "/attachments", c.body)
			if code != http.StatusBadRequest {
				t.Fatalf("%s answered %d: %v", c.name, code, out)
			}
			if r.cam.body(jt808.MsgAlarmUpload) != nil {
				t.Fatalf("the camera was sent a truncated or wrapped %s", c.name)
			}
		})
	}
}

func TestCardWindowsRefuseYearsOutsideTwoDigits(t *testing.T) {
	r := setup(t)
	for _, window := range []string{
		`"from":"2100-01-01T00:00:00Z","to":"2100-01-01T00:05:00Z"`,
		`"from":"1999-12-31T23:55:00Z","to":"1999-12-31T23:59:00Z"`,
	} {
		code, out := r.post(t, "/playback", `{"channel":1,`+window+`}`)
		if code != http.StatusBadRequest {
			t.Errorf("a window in %s answered %d: %v", window, code, out)
		}
	}
	if r.cam.body(jt808.MsgPlayback) != nil {
		t.Error("an out-of-range window reached the camera")
	}
}

func setupCustom(t *testing.T, pulls *pull.Registry, configure func(*api.Options), handle func(*camera, *terminal.Client, *jt808.Message) bool) *rig {
	t.Helper()
	platform := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(platform.Close)

	out := sink.New(sink.Options{URL: platform.URL, BatchMax: 1, Interval: 10 * time.Millisecond})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go out.Run(ctx)

	dir := t.TempDir()
	store, err := media.NewDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	cameras := ingest.New(ingest.Options{
		Decoder: &decode.Decoder{Loc: time.UTC, Now: time.Now},
		Sink:    out, Files: media.Keeper{Store: store, Sink: out}, Pulls: pulls,
	})
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = cameras.Serve(l) }()
	t.Cleanup(func() { _ = cameras.Close() })

	streams := live.New(live.Options{Dir: t.TempDir()})
	t.Cleanup(func() { _ = streams.Close() })
	opts := api.Options{
		Token: token, Server: cameras, Sink: out, Live: streams,
		MediaHost: "media.example", MediaTCP: 1078, Loc: time.UTC,
	}
	if configure != nil {
		configure(&opts)
	}
	control := httptest.NewServer(api.Handler(opts))
	t.Cleanup(control.Close)

	dev, err := terminal.Dial(l.Addr().String(), ident, jt808.V2019)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dev.Close() })
	cam := &camera{got: map[jt808.MsgID][]byte{}, dev: dev, refuse: map[jt808.MsgID]uint8{}}
	if handle == nil {
		go func() { _ = dev.Serve(cam.handle) }()
	} else {
		go func() {
			_ = dev.Serve(func(client *terminal.Client, m *jt808.Message) bool {
				return handle(cam, client, m)
			})
		}()
	}
	if err := dev.Heartbeat(); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return len(cameras.Sessions().Devices()) == 1 })
	return &rig{api: control.URL, cam: cam, dir: dir, live: streams, batch: func() []contract.Batch { return nil }}
}

func setupFrameWait(t *testing.T, wait time.Duration) *rig {
	return setupCustom(t, nil, func(o *api.Options) { o.FrameWait = wait }, nil)
}

func TestAFrameThatNeverArrivesStillStopsThePlayback(t *testing.T) {
	r := setupFrameWait(t, 50*time.Millisecond)

	code, out := r.post(t, "/frame", `{"channel":1,"at":"2026-12-09T10:00:00Z"}`)
	if code != http.StatusNotFound {
		t.Fatalf("a frame that never arrived answered %d: %v", code, out)
	}
	waitFor(t, func() bool { return r.cam.body(jt808.MsgPlaybackControl) != nil })
	var stop jt808.PlaybackControl
	if err := stop.Decode(r.cam.body(jt808.MsgPlaybackControl)); err != nil {
		t.Fatal(err)
	}
	if stop.Channel != 1 || stop.Command != jt808.PlaybackStop {
		t.Fatalf("the camera was told %+v", stop)
	}
}
