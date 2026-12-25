// The new device commands against a terminal that answers like a camera: photo, settings, PTZ.
// Also the other direction — a file the camera pushes, which has to land on disk and reach the platform.
package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/terminal"

	"github.com/assettrackhq/routly/gateway/internal/api"
	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/contract"
	"github.com/assettrackhq/routly/gateway/internal/decode"
	"github.com/assettrackhq/routly/gateway/internal/ingest"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/media"
	"github.com/assettrackhq/routly/gateway/internal/sink"
)

const ident = "869951030000001"

// camera is the test's other half: a terminal that answers the commands this gateway
// sends and remembers what it was asked, which is the only way to check a command that
// is supposed to be one specific message on the wire.
type camera struct {
	mu   sync.Mutex
	got  map[jt808.MsgID][]byte
	dev  *terminal.Client
	acks int
	// refuse names the commands this camera declines, with the result it answers.
	refuse map[jt808.MsgID]uint8
}

func (c *camera) handle(dev *terminal.Client, m *jt808.Message) bool {
	c.mu.Lock()
	c.got[m.Header.ID] = append([]byte(nil), m.Body...)
	if m.Header.ID == jt808.MsgMediaReply {
		c.acks++
	}
	result, refusing := c.refuse[m.Header.ID]
	c.mu.Unlock()

	if refusing {
		_ = dev.Ack(m, result)
		return true
	}

	switch m.Header.ID {
	case jt808.MsgCameraShoot:
		reply := jt808.ShootReply{Serial: m.Header.Serial, Result: 0, IDs: []uint32{42}}
		_, _ = dev.Send(jt808.MsgShootReply, reply.AppendBody(nil))
		return true
	case jt808.MsgQueryParams, jt808.MsgQuerySomeParams:
		list := jt808.ParameterList{Serial: m.Header.Serial, Params: []jt808.Param{
			jt808.WordParam(jt808.ParamHeartbeat, 60),
			jt808.StringParam(jt808.ParamMainServer, "gw.routly.app"),
		}}
		_, _ = dev.Send(jt808.MsgParameterList, list.AppendBody(nil))
		return true
	}
	return false
}

func (c *camera) body(id jt808.MsgID) []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.got[id]
}

type rig struct {
	api   string
	cam   *camera
	dir   string
	live  *live.Server
	batch func() []contract.Batch
}

func setup(t *testing.T) *rig {
	t.Helper()
	return setupWith(t, nil)
}

// setupWith is the rig with a book of camera clocks shared by the decoder and the API.
func setupWith(t *testing.T, clocks *clock.Book) *rig {
	t.Helper()

	var mu sync.Mutex
	var batches []contract.Batch
	platform := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var b contract.Batch
		if err := json.Unmarshal(body, &b); err == nil {
			mu.Lock()
			batches = append(batches, b)
			mu.Unlock()
		}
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
		Decoder: &decode.Decoder{Loc: time.UTC, Clocks: clocks, Now: time.Now},
		Sink:    out, Files: media.Keeper{Store: store, Sink: out},
	})
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = cameras.Serve(l) }()
	t.Cleanup(func() { _ = cameras.Close() })

	media := live.New(live.Options{Dir: t.TempDir()})
	t.Cleanup(func() { _ = media.Close() })
	control := httptest.NewServer(api.Handler(api.Options{
		Token: token, Server: cameras, Sink: out, Live: media,
		MediaHost: "media.example", MediaTCP: 1078, Loc: time.UTC, Clocks: clocks,
	}))
	t.Cleanup(control.Close)

	dev, err := terminal.Dial(l.Addr().String(), ident, jt808.V2019)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dev.Close() })
	cam := &camera{got: map[jt808.MsgID][]byte{}, dev: dev, refuse: map[jt808.MsgID]uint8{}}
	go func() { _ = dev.Serve(cam.handle) }()
	if err := dev.Heartbeat(); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return len(cameras.Sessions().Devices()) == 1 })

	return &rig{api: control.URL, cam: cam, dir: dir, live: media, batch: func() []contract.Batch {
		mu.Lock()
		defer mu.Unlock()
		return append([]contract.Batch(nil), batches...)
	}}
}

func (r *rig) post(t *testing.T, path, body string) (int, map[string]any) {
	t.Helper()
	resp, err := post(r.api+"/v1/devices/"+ident+path, bytes.NewBufferString(body))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func TestAPhotoIsOrderedAndItsFileIdsComeBack(t *testing.T) {
	r := setup(t)

	code, out := r.post(t, "/photo", `{"channel":1,"shots":1,"quality":5}`)
	if code != http.StatusOK {
		t.Fatalf("photo answered %d: %v", code, out)
	}
	ids, _ := out["mediaIds"].([]any)
	if len(ids) != 1 || ids[0].(float64) != 42 {
		t.Fatalf("file ids came back as %v", out["mediaIds"])
	}

	var order jt808.CameraShoot
	if err := order.Decode(r.cam.body(jt808.MsgCameraShoot)); err != nil {
		t.Fatal(err)
	}
	if order.Channel != 1 || order.Shots != 1 || order.Quality != 5 {
		t.Fatalf("the camera was told %+v", order)
	}
}

func TestTextMessageUsesUrgentOnly8300AndTheWholeJTBody(t *testing.T) {
	r := setup(t)
	// Ignore the time-zone question sent on connect; this checks only the caller's display text.
	waitFor(t, func() bool { return r.cam.body(jt808.MsgTextMessage) != nil })

	text := strings.Repeat("é", 510) + "a" // 1021 UTF-8 bytes: all but flags and kind in 1023.
	body := fmt.Sprintf(`{"text":%q,"urgent":true,"display":false,"speak":false}`, text)
	code, out := r.post(t, "/message", body)
	if code != http.StatusOK {
		t.Fatalf("maximum text answered %d: %v", code, out)
	}
	if out["terminalResponse"] != "answered" || out["driverAction"] != "not_reported" {
		t.Fatalf("terminal evidence was %v; no application acknowledgement may be inferred", out)
	}
	wire := r.cam.body(jt808.MsgTextMessage)
	if len(wire) != 1023 {
		t.Fatalf("0x8300 body has %d bytes, want the full 1023", len(wire))
	}
	if wire[0] != jt808.TextUrgent || wire[1] != 1 {
		t.Fatalf("0x8300 flags and kind are %v, want urgent-only and type 1", wire[:2])
	}
	if string(wire[2:]) != text {
		t.Fatal("0x8300 did not carry the exact non-ASCII text to the referenced terminal")
	}

	code, out = r.post(t, "/message", fmt.Sprintf(`{"text":%q,"urgent":true}`, strings.Repeat("é", 511)))
	if code != http.StatusBadRequest {
		t.Fatalf("1022 text bytes answered %d: %v", code, out)
	}
	if after := r.cam.body(jt808.MsgTextMessage); !bytes.Equal(after, wire) {
		t.Fatal("oversized text was sent instead of refused without truncation")
	}
}

func TestStoredDriverTextUsesTheFittedTerminalResponse(t *testing.T) {
	r := setup(t)
	waitFor(t, func() bool { return r.cam.body(jt808.MsgTextMessage) != nil })
	code, out := r.post(t, "/command", `{"name":"device.message","properties":{"text":"Replay exact text"}}`)
	if code != http.StatusOK {
		t.Fatalf("stored display message answered %d: %v", code, out)
	}
	if out["terminalResponse"] != "answered" || out["driverAction"] != "not_reported" {
		t.Fatalf("stored display message returned unqualified evidence %v", out)
	}
	if _, invented := out["text"]; invented {
		t.Fatalf("a general terminal acknowledgement invented reply text: %v", out)
	}
	if _, measured := out["rttMs"].(float64); !measured {
		t.Fatalf("stored display message omitted measured response latency: %v", out)
	}
	wire := r.cam.body(jt808.MsgTextMessage)
	if wire[0] != jt808.TextUrgent || string(wire[2:]) != "Replay exact text" {
		t.Fatalf("stored display message did not use urgent-only 0x8300: %v", wire)
	}
}

func TestSettingsGoOutAndComeBackReadable(t *testing.T) {
	r := setup(t)

	code, out := r.post(t, "/params", `{"params":[{"id":1,"word":30},{"id":19,"text":"gw.routly.app"}]}`)
	if code != http.StatusOK {
		t.Fatalf("set answered %d: %v", code, out)
	}
	var written jt808.SetParameters
	if err := written.Decode(r.cam.body(jt808.MsgSetParams)); err != nil {
		t.Fatal(err)
	}
	if len(written.Params) != 2 || string(written.Params[1].Value) != "gw.routly.app" {
		t.Fatalf("the camera was told %+v", written.Params)
	}

	code, out = r.post(t, "/params/query", `{"ids":[1]}`)
	if code != http.StatusOK {
		t.Fatalf("query answered %d: %v", code, out)
	}
	list, _ := out["params"].([]any)
	if len(list) != 2 {
		t.Fatalf("settings came back as %v", out["params"])
	}
	first, _ := list[0].(map[string]any)
	if first["number"].(float64) != 60 || first["hex"].(string) != "003c" {
		t.Fatalf("the heartbeat came back as %v", first)
	}
	second, _ := list[1].(map[string]any)
	if second["text"].(string) != "gw.routly.app" {
		t.Fatalf("the server address came back as %v", second)
	}
}

// A wrong verb has to be answered by the gateway, not forwarded: the camera would
// silently do nothing, and the caller would read that as success.
func TestAnUnknownPTZDirectionIsRefusedWithTheListOfRealOnes(t *testing.T) {
	r := setup(t)

	code, out := r.post(t, "/ptz", `{"command":"rotate","direction":"widdershins"}`)
	if code != http.StatusBadRequest {
		t.Fatalf("a nonsense direction answered %d: %v", code, out)
	}
	allowed, _ := out["allowed"].([]any)
	if len(allowed) == 0 || allowed[0].(string) != "down" {
		t.Fatalf("the refusal listed %v", out["allowed"])
	}
	if r.cam.body(jt808.MsgPTZRotate) != nil {
		t.Fatal("the camera was sent a direction that does not exist")
	}

	code, _ = r.post(t, "/ptz", `{"command":"rotate","direction":"left","speed":128,"channel":1}`)
	if code != http.StatusOK {
		t.Fatalf("a real direction answered %d", code)
	}
	var p jt808.PTZ
	p.Command = jt808.MsgPTZRotate
	if err := p.Decode(r.cam.body(jt808.MsgPTZRotate)); err != nil {
		t.Fatal(err)
	}
	if p.Action != jt808.PTZLeft || p.Speed != 128 {
		t.Fatalf("the camera was told %+v", p)
	}
}

func TestAPushedSnapshotIsStoredAcknowledgedAndPublished(t *testing.T) {
	r := setup(t)
	body := append([]byte{0}, []byte("*getinfo:system#GMT:+0:0*")...)
	if _, err := r.cam.dev.Send(jt808.MsgID(0x6006), body); err != nil {
		t.Fatal(err)
	}
	jpeg := []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10}

	file := jt808.Multimedia{
		ID: 42, Kind: 0, Format: 0, Event: jt808.MediaEventManual, Channel: 2,
		Position: jt808.Location{
			Lat: 59329300, Lon: 18068600,
			Time: jt808.Time{Year: 26, Month: 9, Day: 19, Hour: 21, Minute: 14},
		},
		Data: jpeg,
	}
	if _, err := r.cam.dev.Send(jt808.MsgMultimedia, file.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}

	want := filepath.Join(r.dir, ident, "2026-09-19", ident+"_2_42_1789852440.jpg")
	waitFor(t, func() bool { _, err := os.Stat(want); return err == nil })
	stored, err := os.ReadFile(want)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(stored, jpeg) {
		t.Fatalf("the file on disk is %x", stored)
	}

	// The acknowledgement is what stops the camera sending it again, and it must be
	// the only answer: a general reply on top of it is a second answer to one message.
	waitFor(t, func() bool {
		r.cam.mu.Lock()
		defer r.cam.mu.Unlock()
		return r.cam.acks == 1
	})
	var ack jt808.MultimediaReply
	if err := ack.Decode(r.cam.body(jt808.MsgMediaReply)); err != nil {
		t.Fatal(err)
	}
	if ack.ID != 42 || len(ack.Retries) != 0 {
		t.Fatalf("acknowledged %+v", ack)
	}

	var got contract.Media
	waitFor(t, func() bool {
		for _, b := range r.batch() {
			for _, m := range b.Media {
				got = m
				return true
			}
		}
		return false
	})
	if got.Kind != "snapshot" || got.Ident != ident || got.SizeBytes != int64(len(jpeg)) {
		t.Fatalf("the platform was told %+v", got)
	}
	if got.Channel == nil || *got.Channel != 2 {
		t.Fatalf("channel came through as %v", got.Channel)
	}
	if got.ContentType != "image/jpeg" || got.StorageKey != ident+"/2026-09-19/"+ident+"_2_42_1789852440.jpg" {
		t.Fatalf("stored as %s (%s)", got.StorageKey, got.ContentType)
	}
	if got.StartedAt.UTC().Format(time.RFC3339) != "2026-09-19T21:14:00Z" {
		t.Fatalf("taken at %s", got.StartedAt)
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("timed out waiting for the gateway")
}

const cardWindow = `"from":"2026-12-09T10:00:00Z","to":"2026-12-09T10:05:00Z"`

// The camera heard the order and said no: the caller is told, and what the order armed
// before it went out is taken back, or the channel would stay held for a pull nobody plays.
func TestARefusedPlaybackIsABadGatewayAndIsUndone(t *testing.T) {
	r := setup(t)
	r.cam.mu.Lock()
	r.cam.refuse[jt808.MsgPlayback] = 1
	r.cam.mu.Unlock()

	code, out := r.post(t, "/playback", `{"channel":1,`+cardWindow+`,"record":true,"requestId":"req-1"}`)
	if code != http.StatusBadGateway {
		t.Fatalf("a refused playback answered %d: %v", code, out)
	}
	if msg, _ := out["error"].(string); !strings.Contains(msg, "refused") || !strings.Contains(msg, "result 1") {
		t.Errorf("the answer does not name the refusal: %v", out)
	}
	if r.live.Pulling(ident, 1) {
		t.Error("the refused pull still holds its channel")
	}
	if r.live.CardAsked(ident, 1) {
		t.Error("the channel is still marked as playing its card")
	}
	if r.live.Recording(ident, 1) {
		t.Error("the refused pull's recording is still armed")
	}
}

func TestAPullHoldsItsChannelAgainstEveryOtherOrder(t *testing.T) {
	r := setup(t)
	r.live.ArmPull(ident, 1, live.Arm{RequestID: "req-1"})

	for path, body := range map[string]string{
		"/frame":         `{"channel":1,"at":"2026-12-09T10:00:00Z"}`,
		"/playback/stop": `{"channel":1}`,
		"/playback":      `{"channel":1,` + cardWindow + `}`,
	} {
		if code, out := r.post(t, path, body); code != http.StatusConflict {
			t.Errorf("%s on a channel being pulled answered %d: %v", path, code, out)
		}
	}
	if r.cam.body(jt808.MsgPlayback) != nil || r.cam.body(jt808.MsgPlaybackControl) != nil {
		t.Error("an order reached the camera that would have cut the pull")
	}
	if !r.live.Pulling(ident, 1) || r.live.CardAsked(ident, 1) {
		t.Error("the refused orders changed what the pull holds")
	}

	if code, out := r.post(t, "/playback/stop", `{"channel":2}`); code != http.StatusOK {
		t.Errorf("another channel answered %d: %v", code, out)
	}
}

func TestInputThatDoesNotFitItsFieldIsRefused(t *testing.T) {
	r := setup(t)
	cases := []struct{ path, body string }{
		{"/live", `{"channel":256}`},
		{"/live", `{"channel":-1}`},
		{"/record", `{"channel":300}`},
		{"/photo", `{"channel":256,"shots":1}`},
		{"/photo", `{"channel":1,"shots":70000}`},
		{"/ptz", `{"channel":256,"command":"up"}`},
		{"/talk", `{"channel":256}`},
		{"/sd/list", `{"channel":256,` + cardWindow + `}`},
		{"/sd/upload", `{"channel":1,` + cardWindow + `,"host":"ftp.example","port":70000}`},
		{"/attachments", `{"alarmNo":"a","terminalId":"t","time":"2026-12-09 10:00:00","serial":256,"count":1}`},
		{"/attachments", `{"alarmNo":"a","terminalId":"t","time":"2026-12-09 10:00:00","serial":1,"count":256}`},
		{"/frame", `{"channel":256,"at":"2026-12-09T10:00:00Z"}`},
		{"/playback/stop", `{"channel":256}`},
	}
	for _, c := range cases {
		if code, out := r.post(t, c.path, c.body); code != http.StatusBadRequest {
			t.Errorf("%s %s answered %d: %v", c.path, c.body, code, out)
		}
	}
}

func TestACardWindowNeedsAStartAndAnEndAfterIt(t *testing.T) {
	r := setup(t)
	for _, path := range []string{"/playback", "/sd/list", "/sd/upload"} {
		for _, window := range []string{
			`"to":"2026-12-09T10:05:00Z"`,
			`"from":"2026-12-09T10:05:00Z","to":"2026-12-09T10:00:00Z"`,
		} {
			body := `{"channel":1,"host":"ftp.example","port":21,` + window + `}`
			if code, out := r.post(t, path, body); code != http.StatusBadRequest {
				t.Errorf("%s with %s answered %d: %v", path, window, code, out)
			}
		}
	}
	if r.cam.body(jt808.MsgPlayback) != nil {
		t.Error("a bad window reached the camera")
	}
}

func TestTheTokenIsComparedWholeAndAnEmptyOneLetsNobodyIn(t *testing.T) {
	h := func(token string) http.Handler {
		return api.Handler(api.Options{Token: token, Server: ingest.New(ingest.Options{}), Sink: sink.New(sink.Options{URL: "http://127.0.0.1:1"})})
	}
	call := func(h http.Handler, header string) int {
		req := httptest.NewRequest(http.MethodGet, "/v1/devices", nil)
		if header != "" {
			req.Header.Set("Authorization", header)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}

	guarded := h("s3cret")
	for header, want := range map[string]int{
		"":              http.StatusUnauthorized,
		"Bearer wrong":  http.StatusUnauthorized,
		"Bearer s3cre":  http.StatusUnauthorized,
		"Bearer s3cret": http.StatusOK,
	} {
		if got := call(guarded, header); got != want {
			t.Errorf("Authorization %q answered %d, want %d", header, got, want)
		}
	}
	for _, header := range []string{"", "Bearer ", "Bearer"} {
		if got := call(h(""), header); got != http.StatusUnauthorized {
			t.Errorf("an empty token let Authorization %q in with %d", header, got)
		}
	}
}

// logged finds the device log entry for ident with that event and reason, waiting for the sink.
func (r *rig) logged(t *testing.T, event, reason string) contract.LogEntry {
	t.Helper()
	var got *contract.LogEntry
	waitFor(t, func() bool {
		for _, b := range r.batch() {
			for _, e := range b.Log {
				if e.Ident == ident && e.Event == event && e.Reason == reason {
					got = &e
					return true
				}
			}
		}
		return false
	})
	return *got
}

func TestReachAsksForTheHeartbeatAndIsLogged(t *testing.T) {
	r := setup(t)

	code, out := r.post(t, "/reach", "")
	if code != http.StatusOK || out["state"] != "answered" || out["heartbeatSeconds"] != float64(60) {
		t.Fatalf("reach answered %d: %v", code, out)
	}
	if _, ok := out["rttMs"].(float64); !ok {
		t.Fatalf("reach without rttMs: %v", out)
	}
	want := jt808.QuerySomeParameters{IDs: []uint32{jt808.ParamHeartbeat}}
	if got := r.cam.body(jt808.MsgQuerySomeParams); !bytes.Equal(got, want.AppendBody(nil)) {
		t.Fatalf("the camera was asked % x", got)
	}
	r.logged(t, "command.sent", "")
	if e := r.logged(t, "command.answered", ""); e.Command != "0x8106" || e.RttMs == nil {
		t.Fatalf("answered entry %+v", e)
	}

	r.cam.mu.Lock()
	r.cam.refuse[jt808.MsgQuerySomeParams] = jt808.ResultFailure
	r.cam.mu.Unlock()
	if code, out := r.post(t, "/reach", ""); code != http.StatusOK || out["state"] != "answered" || out["heartbeatSeconds"] != nil {
		t.Fatalf("a refusal is still the camera answering, got %d: %v", code, out)
	}
	r.logged(t, "command.failed", "refused")

	resp, err := post(r.api+"/v1/devices/999/reach", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var absent map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&absent)
	if resp.StatusCode != http.StatusOK || absent["state"] != "not_connected" {
		t.Fatalf("an absent camera answered %d: %v", resp.StatusCode, absent)
	}
}

// A card window is asked for in the camera's own clock: 14:00 UTC is 15:00 on a camera set
// to UTC+1, and the same window sent as 14:00 would play the hour before.
func TestACardWindowIsSentInTheCameraClock(t *testing.T) {
	clocks, _ := clock.Open("")
	clocks.Declare(ident, time.Hour)
	r := setupWith(t, clocks)
	body := `{"channel":1,"from":"2026-12-16T14:00:00Z","to":"2026-12-16T14:05:00Z"}`
	if code, out := r.post(t, "/playback", body); code != http.StatusOK {
		t.Fatalf("playback answered %d: %v", code, out)
	}
	var p jt808.Playback
	if err := p.Decode(r.cam.body(jt808.MsgPlayback)); err != nil {
		t.Fatal(err)
	}
	if p.From.Hour != 15 || p.From.Minute != 0 || p.To.Hour != 15 || p.To.Minute != 5 {
		t.Fatalf("window sent as %+v to %+v, want 15:00 to 15:05", p.From, p.To)
	}
}
