package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"
	"github.com/assettrackhq/routly/gateway/internal/live"
)

func callN9MPath(t *testing.T, apiURL, path, body string) (int, []byte, error) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, apiURL+"/v1/devices/"+n9mIdent+path, strings.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+n9mToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	var buf bytes.Buffer
	_, _ = buf.ReadFrom(resp.Body)
	return resp.StatusCode, buf.Bytes(), nil
}

func decodeMap(t *testing.T, b []byte) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(b, &out); err != nil {
		t.Fatalf("answer %q: %v", b, err)
	}
	return out
}

func fileListReply(session string, serial any, record, channel, size string) string {
	return fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"%s","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":[%q],"RECORDCHANNEL":[%s],"RECORDID":["0-0-58"],"RECORDSIZE":[%s],`+
		`"FILETYPE":[1],"LOCK":[0],"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],`+
		`"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`, session, serial, record, channel, size)
}

// setOffset sends the recorder's MAIN+TIMEP config answer and waits for a keepalive
// ack, which the link only writes after it has processed the config frame before it.
func (c *n9mControl) setOffset(t *testing.T, minutes int) {
	t.Helper()
	writeN9MFrame(t, c.conn, []byte(fmt.Sprintf(
		`{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":%d}}},"SESSION":%q}`,
		minutes, c.session)))
	writeN9MFrame(t, c.conn, []byte(fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"KEEPALIVE","SESSION":%q}`, c.session)))
	_ = c.conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		payload, err := c.frames.Next()
		if err != nil {
			t.Fatalf("keepalive after config answer: %v", err)
		}
		m, err := n9m.Parse(payload)
		if err != nil {
			t.Fatalf("keepalive answer %q: %v", payload, err)
		}
		if m.Kind() == n9m.KindKeepalive {
			return
		}
	}
}

func openN9MMedia(t *testing.T, r *n9mRig, session, name string) net.Conn {
	t.Helper()
	media, err := net.Dial("tcp", r.n9mAddr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = media.Close() })
	writeN9MFrame(t, media, []byte(fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CREATESTREAM","PARAMETER":{"STREAMNAME":%q},"SESSION":%q}`,
		name, session)))
	frames := n9m.NewFrameReader(media)
	ackPayload, err := frames.Next()
	if err != nil {
		t.Fatalf("handshake answer: %v", err)
	}
	ack, err := n9m.Parse(ackPayload)
	if err != nil || ack.Operation != n9m.OpCreateStream {
		t.Fatalf("handshake answer %q: %v", ackPayload, err)
	}
	res, err := ack.Result()
	if err != nil || res == nil || res.ErrorCode != 0 || res.StreamName != name {
		t.Fatalf("handshake result %+v: %v", res, err)
	}
	return media
}

func TestN9MSdListBeforeClockOffsetIsRefused(t *testing.T) {
	r := newN9MRig(t)
	dialN9MControl(t, r)

	code, body, err := callN9MPath(t, r.api, "/sd/list",
		`{"channel":0,"from":"2026-12-21T12:00:00Z","to":"2026-12-21T12:30:00Z"}`)
	if err != nil || code != http.StatusConflict {
		t.Fatalf("sd/list before OFS known answered %d %s: %v, want 409", code, body, err)
	}
	if got := decodeMap(t, body)["code"]; got != "busy" {
		t.Fatalf("sd/list before OFS known code %v, want busy", got)
	}
}

func TestN9MSdListRouteUsesFileList(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)
	rec.setOffset(t, 0)

	type answer struct {
		code int
		body []byte
		err  error
	}
	done := make(chan answer, 1)
	go func() {
		code, body, err := callN9MPath(t, r.api, "/sd/list",
			`{"channel":0,"from":"2026-12-21T12:00:00Z","to":"2026-12-21T12:30:00Z"}`)
		done <- answer{code, body, err}
	}()
	req := rec.next(t)
	if req.Module != "STORM" || req.Operation != "QUERYFILELIST" || req.Session != rec.session {
		t.Fatalf("card list order %+v", req)
	}
	var p map[string]any
	if err := json.Unmarshal(req.Parameter, &p); err != nil {
		t.Fatal(err)
	}
	if p["CHANNEL"] != float64(65535) || p["STARTTIME"] != "20261221120000" || p["ENDTIME"] != "20261221123000" {
		t.Fatalf("file list parameter %v", p)
	}
	writeN9MFrame(t, rec.conn, []byte(fileListReply(rec.session, p["SERIAL"],
		"20261221121024-20261221121300", "0", "129141120")))
	got := <-done
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("sd/list answered %d %s: %v", got.code, got.body, got.err)
	}
	body := decodeMap(t, got.body)
	if body["command"] != "QUERYFILELIST" {
		t.Fatalf("answer %v", body)
	}
	res, _ := body["resources"].([]any)
	if len(res) != 1 {
		t.Fatalf("resources %v", body["resources"])
	}
	clip, _ := res[0].(map[string]any)
	if clip["channel"] != float64(1) || clip["from"] != "2026-12-21T12:10:24Z" ||
		clip["to"] != "2026-12-21T12:13:00Z" || clip["sizeBytes"] != float64(129141120) {
		t.Fatalf("clip %v", clip)
	}
}

func TestN9MSdListRefusesWindowOverMaxDays(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)
	rec.setOffset(t, 0)

	code, body, err := callN9MPath(t, r.api, "/sd/list",
		`{"channel":0,"from":"2026-12-01T00:00:00Z","to":"2026-12-08T00:00:00Z"}`)
	if err != nil || code != http.StatusBadRequest {
		t.Fatalf("sd/list over max days answered %d %s: %v, want 400", code, body, err)
	}
	if got := decodeMap(t, body)["code"]; got != "invalid" {
		t.Fatalf("sd/list over max days code %v, want invalid", got)
	}
}

func TestN9MPlaybackRouteStreamsMediaAndStops(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)
	rec.setOffset(t, 0)

	type answer struct {
		code int
		body []byte
		err  error
	}
	done := make(chan answer, 1)
	go func() {
		code, body, err := callN9MPath(t, r.api, "/playback",
			`{"channel":1,"from":"2026-12-21T15:10:24Z","to":"2026-12-21T15:10:26Z"}`)
		done <- answer{code, body, err}
	}()
	listReq := rec.next(t)
	if listReq.Operation != n9m.OpQueryFileList {
		t.Fatalf("first order %s, want %s", listReq.Operation, n9m.OpQueryFileList)
	}
	var lp map[string]any
	if err := json.Unmarshal(listReq.Parameter, &lp); err != nil {
		t.Fatal(err)
	}
	writeN9MFrame(t, rec.conn, []byte(fileListReply(rec.session, lp["SERIAL"],
		"20261221151024-20261221151026", "0", "1234")))

	order := rec.next(t)
	if order.Operation != n9m.OpRequestRemotePlayback {
		t.Fatalf("playback order %s", order.Operation)
	}
	var p struct {
		Channel    int    `json:"CHANNEL"`
		StartTime  string `json:"STARTTIME"`
		EndTime    string `json:"ENDTIME"`
		IPAndPort  string `json:"IPANDPORT"`
		StreamName string `json:"STREAMNAME"`
		StreamType int    `json:"STREAMTYPE"`
		VideoType  int    `json:"VIDEOTYPE"`
		PBST       int    `json:"PBST"`
	}
	if err := json.Unmarshal(order.Parameter, &p); err != nil {
		t.Fatal(err)
	}
	if p.Channel != 1 || p.StartTime != "20261221151024" || p.EndTime != "20261221151026" ||
		p.IPAndPort != r.mediaAddr || p.StreamType != 1 || p.VideoType != 2 || p.PBST != 0 ||
		!strings.HasPrefix(p.StreamName, "7_"+n9mIdent+"_1_") || len(p.StreamName) != len("7_"+n9mIdent+"_1_")+6 {
		t.Fatalf("playback parameter %+v", p)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, rec.session, p.StreamName)))
	got := <-done
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("playback answered %d %s: %v", got.code, got.body, got.err)
	}
	if body := decodeMap(t, got.body); body["command"] != "REQUESTREMOTEPLAYBACK" {
		t.Fatalf("playback answer %v", body)
	}

	media := openN9MMedia(t, r, rec.session, p.StreamName)
	if _, err := media.Write(n9mFramedVideo(t)); err != nil {
		t.Fatal(err)
	}
	fedPath := r.liveDir + "/" + n9mIdent + "/1/fed.h264"
	awaitContains(t, fedPath, "N9M-KEY")

	stopDone := make(chan answer, 1)
	go func() {
		code, body, err := callN9MPath(t, r.api, "/playback/stop", `{"channel":1}`)
		stopDone <- answer{code, body, err}
	}()
	stopReq := rec.next(t)
	if stopReq.Operation != n9m.OpControlRemotePlayback {
		t.Fatalf("stop order %s", stopReq.Operation)
	}
	var sp struct {
		Channel    int    `json:"CHANNEL"`
		Playback   int    `json:"PALYBACKCMD"`
		PT         int    `json:"PT"`
		StreamName string `json:"STREAMNAME"`
	}
	if err := json.Unmarshal(stopReq.Parameter, &sp); err != nil {
		t.Fatal(err)
	}
	if sp.Channel != 1 || sp.Playback != 0 || sp.PT != 4 || sp.StreamName != p.StreamName {
		t.Fatalf("stop parameter %+v", sp)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`, rec.session)))
	stopped := <-stopDone
	if stopped.err != nil || stopped.code != http.StatusOK {
		t.Fatalf("stop answered %d %s: %v", stopped.code, stopped.body, stopped.err)
	}
	if body := decodeMap(t, stopped.body); body["command"] != "CONTROLREMOTEPLAYBACK" {
		t.Fatalf("stop answer %v", body)
	}
}

func TestN9MFrameRouteTakesAKeyPicture(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)
	rec.setOffset(t, 0)

	type answer struct {
		code int
		body []byte
		err  error
	}
	done := make(chan answer, 1)
	go func() {
		code, body, err := callN9MPath(t, r.api, "/frame",
			`{"channel":1,"at":"2026-12-21T15:10:24Z"}`)
		done <- answer{code, body, err}
	}()
	listReq := rec.next(t)
	if listReq.Operation != n9m.OpQueryFileList {
		t.Fatalf("frame first order %s", listReq.Operation)
	}
	var lp map[string]any
	_ = json.Unmarshal(listReq.Parameter, &lp)
	writeN9MFrame(t, rec.conn, []byte(fileListReply(rec.session, lp["SERIAL"],
		"20261221151024-20261221151300", "0", "1234")))
	order := rec.next(t)
	if order.Operation != n9m.OpRequestRemotePlayback {
		t.Fatalf("frame playback order %s", order.Operation)
	}
	var p struct {
		Channel    int    `json:"CHANNEL"`
		StartTime  string `json:"STARTTIME"`
		EndTime    string `json:"ENDTIME"`
		StreamName string `json:"STREAMNAME"`
	}
	_ = json.Unmarshal(order.Parameter, &p)
	if p.StartTime != "20261221151024" || p.EndTime != "20261221151025" {
		t.Fatalf("frame asked %s..%s, want the one-second window at the moment", p.StartTime, p.EndTime)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, rec.session, p.StreamName)))

	media := openN9MMedia(t, r, rec.session, p.StreamName)
	key := annexB(0x67, "SPS")
	key = append(key, annexB(0x68, "PPS")...)
	key = append(key, annexB(0x65, "FRAME-KEY")...)
	if _, err := media.Write(n9mMediaFrame(t, true, key)); err != nil {
		t.Fatal(err)
	}
	stopReq := rec.next(t)
	if stopReq.Operation != n9m.OpControlRemotePlayback {
		t.Fatalf("frame stop order %s", stopReq.Operation)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`, rec.session)))
	got := <-done
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("frame answered %d %s: %v", got.code, got.body, got.err)
	}
	if !bytes.HasPrefix(got.body, []byte{0xff, 0xd8}) || len(got.body) < 4 {
		t.Fatalf("frame is not the JPEG bytes: % x", got.body)
	}
}

var _ = time.Second

func TestN9MFrameRefusesWhileLiveOrPlaybackRuns(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)
	rec.setOffset(t, 0)

	// Live running on the channel: /frame refuses 409 and sends no card order.
	media := openN9MChannel(t, r, rec, 1)
	key := annexB(0x67, "SPS")
	key = append(key, annexB(0x68, "PPS")...)
	key = append(key, annexB(0x65, "LIVE-KEY")...)
	if _, err := media.Write(n9mMediaFrame(t, true, key)); err != nil {
		t.Fatal(err)
	}
	code, body, err := callN9MPath(t, r.api, "/frame", `{"channel":1,"at":"2026-12-21T15:10:24Z"}`)
	if err != nil || code != http.StatusConflict || decodeMap(t, body)["code"] != "busy" {
		t.Fatalf("frame during live answered %d %s: %v, want 409 busy", code, body, err)
	}
	_ = rec.conn.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	if payload, err := rec.frames.Next(); err == nil {
		t.Fatalf("frame during live sent %s", payload)
	}
	_ = rec.conn.SetReadDeadline(time.Time{})
	if code, body, err := postN9MLive(t, r.api, `{"channel":1,"stop":true}`); err != nil || code != http.StatusOK {
		t.Fatalf("live stop answered %d %v: %v", code, body, err)
	}

	// Playback running on the channel: /frame refuses 409 without stopping it.
	type answer struct {
		code int
		body []byte
		err  error
	}
	done := make(chan answer, 1)
	go func() {
		code, body, err := callN9MPath(t, r.api, "/playback",
			`{"channel":1,"from":"2026-12-21T15:10:24Z","to":"2026-12-21T15:10:26Z"}`)
		done <- answer{code, body, err}
	}()
	listReq := rec.next(t)
	var lp map[string]any
	_ = json.Unmarshal(listReq.Parameter, &lp)
	writeN9MFrame(t, rec.conn, []byte(fileListReply(rec.session, lp["SERIAL"],
		"20261221151024-20261221151300", "0", "1234")))
	order := rec.next(t)
	var p struct {
		StreamName string `json:"STREAMNAME"`
	}
	_ = json.Unmarshal(order.Parameter, &p)
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, rec.session, p.StreamName)))
	if got := <-done; got.err != nil || got.code != http.StatusOK {
		t.Fatalf("playback answered %d %s: %v", got.code, got.body, got.err)
	}

	code, body, err = callN9MPath(t, r.api, "/frame", `{"channel":1,"at":"2026-12-21T15:10:25Z"}`)
	if err != nil || code != http.StatusConflict || decodeMap(t, body)["code"] != "busy" {
		t.Fatalf("frame during playback answered %d %s: %v, want 409 busy", code, body, err)
	}
	_ = rec.conn.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	if payload, err := rec.frames.Next(); err == nil {
		t.Fatalf("frame during playback sent %s", payload)
	}
	_ = rec.conn.SetReadDeadline(time.Time{})

	stopDone := make(chan answer, 1)
	go func() {
		code, body, err := callN9MPath(t, r.api, "/playback/stop", `{"channel":1}`)
		stopDone <- answer{code, body, err}
	}()
	stopReq := rec.next(t)
	if stopReq.Operation != n9m.OpControlRemotePlayback {
		t.Fatalf("stop order %s", stopReq.Operation)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`, rec.session)))
	if got := <-stopDone; got.err != nil || got.code != http.StatusOK {
		t.Fatalf("stop answered %d %s: %v", got.code, got.body, got.err)
	}
}

func TestN9MRecordedPlaybackStopsOldPlaybackBeforeArmingPull(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)
	rec.setOffset(t, 0)

	startPlayback := func(body string) (int, []byte, error) {
		type answer struct {
			code int
			body []byte
			err  error
		}
		done := make(chan answer, 1)
		go func() {
			code, body, err := callN9MPath(t, r.api, "/playback", body)
			done <- answer{code, body, err}
		}()
		listReq := rec.next(t)
		if listReq.Operation != n9m.OpQueryFileList {
			return 0, nil, fmt.Errorf("first order %s, want QUERYFILELIST", listReq.Operation)
		}
		var lp map[string]any
		_ = json.Unmarshal(listReq.Parameter, &lp)
		writeN9MFrame(t, rec.conn, []byte(fileListReply(rec.session, lp["SERIAL"],
			"20261221151024-20261221151026", "0", "1234")))
		order := rec.next(t)
		if order.Operation != n9m.OpRequestRemotePlayback {
			return 0, nil, fmt.Errorf("second order %s, want REQUESTREMOTEPLAYBACK", order.Operation)
		}
		var p struct {
			StreamName string `json:"STREAMNAME"`
		}
		_ = json.Unmarshal(order.Parameter, &p)
		writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
			`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK","SESSION":"%s",`+
				`"RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, rec.session, p.StreamName)))
		got := <-done
		return got.code, got.body, got.err
	}
	code, body, err := startPlayback(`{"channel":1,"from":"2026-12-21T15:10:24Z","to":"2026-12-21T15:10:26Z"}`)
	if err != nil || code != http.StatusOK {
		t.Fatalf("first playback answered %d %s: %v", code, body, err)
	}

	// The recorded playback stops the old session before it arms its own pull, so
	// the old endPlayback cannot end the new recording.
	type answer struct {
		code int
		body []byte
		err  error
	}
	done := make(chan answer, 1)
	go func() {
		code, body, err := callN9MPath(t, r.api, "/playback",
			`{"channel":1,"from":"2026-12-21T15:10:24Z","to":"2026-12-21T15:10:26Z","record":true,"requestId":"req-2"}`)
		done <- answer{code, body, err}
	}()
	stopOld := rec.next(t)
	if stopOld.Operation != n9m.OpControlRemotePlayback {
		t.Fatalf("recorded playback sent %s before stopping the old stream", stopOld.Operation)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`, rec.session)))
	listReq := rec.next(t)
	if listReq.Operation != n9m.OpQueryFileList {
		t.Fatalf("after stopping the old playback sent %s, want QUERYFILELIST", listReq.Operation)
	}
	var lp map[string]any
	_ = json.Unmarshal(listReq.Parameter, &lp)
	writeN9MFrame(t, rec.conn, []byte(fileListReply(rec.session, lp["SERIAL"],
		"20261221151024-20261221151026", "0", "1234")))
	order := rec.next(t)
	var p struct {
		StreamName string `json:"STREAMNAME"`
	}
	_ = json.Unmarshal(order.Parameter, &p)
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, rec.session, p.StreamName)))
	if got := <-done; got.err != nil || got.code != http.StatusOK {
		t.Fatalf("recorded playback answered %d %s: %v", got.code, got.body, got.err)
	}

	stopDone := make(chan error, 1)
	go func() {
		stopDone <- r.n9mSrv.StopPlayback(context.Background(), n9mIdent, 1)
	}()
	stopReq := rec.next(t)
	if stopReq.Operation != n9m.OpControlRemotePlayback {
		t.Fatalf("stop order %s", stopReq.Operation)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`, rec.session)))
	if err := <-stopDone; err != nil {
		t.Fatalf("StopPlayback: %v", err)
	}
}

func TestN9MPullEndsWithPlaybackSession(t *testing.T) {
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)
	rec.setOffset(t, 0)

	type answer struct {
		code int
		body []byte
		err  error
	}
	done := make(chan answer, 1)
	go func() {
		code, body, err := callN9MPath(t, r.api, "/sd/upload",
			`{"channel":1,"from":"2026-12-21T15:10:24Z","to":"2026-12-21T15:10:26Z","requestId":"pull-1"}`)
		done <- answer{code, body, err}
	}()
	listReq := rec.next(t)
	if listReq.Operation != n9m.OpQueryFileList {
		t.Fatalf("first order %s, want QUERYFILELIST", listReq.Operation)
	}
	var lp map[string]any
	_ = json.Unmarshal(listReq.Parameter, &lp)
	writeN9MFrame(t, rec.conn, []byte(fileListReply(rec.session, lp["SERIAL"],
		"20261221151024-20261221151026", "0", "1234")))
	order := rec.next(t)
	if order.Operation != n9m.OpRequestRemotePlayback {
		t.Fatalf("second order %s, want REQUESTREMOTEPLAYBACK", order.Operation)
	}
	var p struct {
		StreamName string `json:"STREAMNAME"`
	}
	_ = json.Unmarshal(order.Parameter, &p)
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, rec.session, p.StreamName)))
	if got := <-done; got.err != nil || got.code != http.StatusOK {
		t.Fatalf("upload answered %d %s: %v", got.code, got.body, got.err)
	}
	if !r.streams.Pulling(n9mIdent, 1) {
		t.Fatal("the pull was not armed")
	}

	// The pull ends with the playback session, not with the two-minute safety timer.
	stopDone := make(chan error, 1)
	go func() {
		stopDone <- r.n9mSrv.StopPlayback(context.Background(), n9mIdent, 1)
	}()
	stopReq := rec.next(t)
	if stopReq.Operation != n9m.OpControlRemotePlayback {
		t.Fatalf("stop order %s", stopReq.Operation)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK","SESSION":"%s",`+
			`"RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`, rec.session)))
	if err := <-stopDone; err != nil {
		t.Fatalf("StopPlayback: %v", err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for r.streams.Pulling(n9mIdent, 1) {
		if time.Now().After(deadline) {
			t.Fatal("the pull stayed armed after its playback session ended")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestN9MSecondUploadRefusesWhilePullOnChannel(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)
	rec.setOffset(t, 0)
	r.streams.ArmPull(n9mIdent, 1, live.Arm{RequestID: "first"})

	type answer struct {
		code int
		body []byte
		err  error
	}
	done := make(chan answer, 1)
	go func() {
		code, body, err := callN9MPath(t, r.api, "/sd/upload",
			`{"channel":1,"from":"2026-12-21T15:10:24Z","to":"2026-12-21T15:10:26Z","requestId":"second"}`)
		done <- answer{code, body, err}
	}()

	_ = rec.conn.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	if payload, err := rec.frames.Next(); err == nil {
		t.Fatalf("second upload sent %s to the recorder", payload)
	}
	_ = rec.conn.SetReadDeadline(time.Time{})

	got := <-done
	if got.err != nil || got.code != http.StatusConflict || decodeMap(t, got.body)["code"] != "busy" {
		t.Fatalf("second upload answered %d %s: %v, want 409 busy", got.code, got.body, got.err)
	}
	if !r.streams.Pulling(n9mIdent, 1) {
		t.Fatal("the pending pull was displaced")
	}
}
