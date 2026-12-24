package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"
)

type n9mRawAnswer struct {
	Sent     json.RawMessage   `json:"sent"`
	Reply    json.RawMessage   `json:"reply"`
	Messages []json.RawMessage `json:"messages"`
	Capture  *string           `json:"capture"`
	Code     string            `json:"code"`
	Error    string            `json:"error"`
}

func postN9MRaw(t *testing.T, apiURL, body string) (int, n9mRawAnswer, error) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, apiURL+"/v1/devices/"+n9mIdent+"/n9m", strings.NewReader(body))
	if err != nil {
		return 0, n9mRawAnswer{}, err
	}
	req.Header.Set("Authorization", "Bearer "+n9mToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, n9mRawAnswer{}, err
	}
	defer resp.Body.Close()
	var out n9mRawAnswer
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return resp.StatusCode, n9mRawAnswer{}, err
	}
	return resp.StatusCode, out, nil
}

func TestN9MRawCommandRoundTripReturnsRawReplyAndOtherMessages(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)

	type result struct {
		code int
		body n9mRawAnswer
		err  error
	}
	done := make(chan result, 1)
	go func() {
		code, body, err := postN9MRaw(t, r.api, `{"module":"STORM","operation":"QUERYFILELIST","parameter":{"CHANNEL":1,"SERIAL":7},"wait_ms":150}`)
		done <- result{code, body, err}
	}()

	req := rec.next(t)
	if req.Module != "STORM" || req.Operation != "QUERYFILELIST" || req.Session != rec.session {
		t.Fatalf("recorded request %+v", req)
	}
	if string(bytes.TrimSpace(req.Parameter)) != `{"CHANNEL":1,"SERIAL":7}` {
		t.Fatalf("recorded parameter %s", req.Parameter)
	}
	other := `{"MODULE":"OTHER","OPERATION":"STATUS","VALUE":3}`
	answer := fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"%s","RESPONSE":{"ERRORCODE":0,"SERIAL":7,"EXTRA":"kept"},"MORE":123}`, rec.session)
	writeN9MFrame(t, rec.conn, []byte(other))
	writeN9MFrame(t, rec.conn, []byte(answer))

	got := <-done
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("raw command answered %d %+v: %v", got.code, got.body, got.err)
	}
	wantSent := fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"%s","PARAMETER":{"CHANNEL":1,"SERIAL":7}}`, rec.session)
	if string(got.body.Sent) != wantSent {
		t.Fatalf("sent %s, want %s", got.body.Sent, wantSent)
	}
	var reply map[string]any
	if err := json.Unmarshal(got.body.Reply, &reply); err != nil {
		t.Fatalf("reply %s: %v", got.body.Reply, err)
	}
	if reply["MORE"] != float64(123) {
		t.Fatalf("reply lost raw field: %v", reply)
	}
	resp, _ := reply["RESPONSE"].(map[string]any)
	if resp["EXTRA"] != "kept" || resp["SERIAL"] != float64(7) {
		t.Fatalf("reply response %v", resp)
	}
	if len(got.body.Messages) != 1 {
		t.Fatalf("messages %s", got.body.Messages)
	}
	var otherSeen map[string]any
	if err := json.Unmarshal(got.body.Messages[0], &otherSeen); err != nil || otherSeen["OPERATION"] != "STATUS" {
		t.Fatalf("other message %s: %v", got.body.Messages[0], err)
	}
	if got.body.Capture != nil {
		t.Fatalf("capture %q with none asked", *got.body.Capture)
	}
}

func TestN9MRawSecondCommandIsBusy(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)

	firstDone := make(chan struct {
		code int
		body n9mRawAnswer
		err  error
	}, 1)
	go func() {
		code, body, err := postN9MRaw(t, r.api, `{"module":"STORM","operation":"GETCALENDAR","wait_ms":300}`)
		firstDone <- struct {
			code int
			body n9mRawAnswer
			err  error
		}{code, body, err}
	}()
	req := rec.next(t)
	if req.Operation != "GETCALENDAR" {
		t.Fatalf("first raw request %+v", req)
	}
	code, body, err := postN9MRaw(t, r.api, `{"module":"STORM","operation":"QUERYFILELIST","wait_ms":50}`)
	if err != nil || code != http.StatusConflict || body.Code != "busy" {
		t.Fatalf("second raw command answered %d %+v: %v, want 409 busy", code, body, err)
	}
	first := <-firstDone
	if first.err != nil || first.code != http.StatusOK {
		t.Fatalf("first raw command answered %d %+v: %v", first.code, first.body, first.err)
	}
}

func TestN9MRawTimeoutHasNullReplyAndMessages(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)

	done := make(chan struct {
		code int
		body n9mRawAnswer
		err  error
	}, 1)
	go func() {
		code, body, err := postN9MRaw(t, r.api, `{"module":"STORM","operation":"GETCALENDAR","wait_ms":120}`)
		done <- struct {
			code int
			body n9mRawAnswer
			err  error
		}{code, body, err}
	}()
	rec.next(t)
	writeN9MFrame(t, rec.conn, []byte(`{"MODULE":"OTHER","OPERATION":"NOTICE"}`))
	got := <-done
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("timeout answered %d %+v: %v", got.code, got.body, got.err)
	}
	if len(got.body.Reply) != 0 && string(got.body.Reply) != "null" {
		t.Fatalf("timeout reply %s, want null", got.body.Reply)
	}
	if len(got.body.Messages) != 1 {
		t.Fatalf("timeout messages %s", got.body.Messages)
	}
}

func TestN9MRawCaptureAdmitsMatchingStreamAndWritesBytes(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)

	done := make(chan struct {
		code int
		body n9mRawAnswer
		err  error
	}, 1)
	go func() {
		code, body, err := postN9MRaw(t, r.api,
			`{"module":"MEDIASTREAMMODEL","operation":"REQUESTREMOTEPLAYBACK","parameter":{"STREAMNAME":"probe-1","CHANNEL":1},"wait_ms":150,"capture_s":1}`)
		done <- struct {
			code int
			body n9mRawAnswer
			err  error
		}{code, body, err}
	}()
	req := rec.next(t)
	if req.Operation != "REQUESTREMOTEPLAYBACK" {
		t.Fatalf("raw request %+v", req)
	}
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK","RESPONSE":{"ERRORCODE":0},"SESSION":"%s"}`,
		rec.session)))
	got := <-done
	if got.err != nil || got.code != http.StatusOK {
		t.Fatalf("capture request answered %d %+v: %v", got.code, got.body, got.err)
	}
	if got.body.Capture == nil {
		t.Fatal("capture request returned no path")
	}
	path := *got.body.Capture
	wantDir := filepath.Join(r.mediaDir, "n9m-probe")
	if filepath.Dir(path) != wantDir {
		t.Fatalf("capture path %q, want under %q", path, wantDir)
	}
	if !strings.HasPrefix(filepath.Base(path), "n9m-"+n9mIdent+"-REQUESTREMOTEPLAYBACK-") {
		t.Fatalf("capture filename %q", filepath.Base(path))
	}

	media, err := net.Dial("tcp", r.n9mAddr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = media.Close() })
	writeN9MFrame(t, media, []byte(fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CREATESTREAM","PARAMETER":{"STREAMNAME":"probe-1"},"SESSION":"%s"}`,
		rec.session)))
	frames := n9m.NewFrameReader(media)
	_ = media.SetReadDeadline(time.Now().Add(2 * time.Second))
	payload, err := frames.Next()
	if err != nil {
		t.Fatalf("no capture ack: %v", err)
	}
	ack, err := n9m.Parse(payload)
	if err != nil || ack.Operation != "CREATESTREAM" {
		t.Fatalf("capture ack %q: %v", payload, err)
	}
	res, err := ack.Result()
	if err != nil || res == nil || res.StreamName != "probe-1" {
		t.Fatalf("capture ack result %+v: %v", res, err)
	}
	const raw = "RAW-PROBE-BYTES"
	if _, err := media.Write([]byte(raw)); err != nil {
		t.Fatal(err)
	}
	_ = media.Close()
	deadline := time.Now().Add(2 * time.Second)
	for {
		b, err := os.ReadFile(path)
		if err == nil && string(b) == raw {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("capture file %q never held %q: %q (%v)", path, raw, b, err)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestN9MRawCaptureRefusesNonMatchingStreamName(t *testing.T) {
	t.Parallel()
	r := newN9MRig(t)
	rec := dialN9MControl(t, r)

	done := make(chan struct {
		code int
		body n9mRawAnswer
		err  error
	}, 1)
	go func() {
		code, body, err := postN9MRaw(t, r.api,
			`{"module":"STORM","operation":"QUERYFILELIST","parameter":{"STREAMNAME":"wanted-stream"},"wait_ms":100,"capture_s":1}`)
		done <- struct {
			code int
			body n9mRawAnswer
			err  error
		}{code, body, err}
	}()
	rec.next(t)
	writeN9MFrame(t, rec.conn, []byte(fmt.Sprintf(
		`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","RESPONSE":{"ERRORCODE":0},"SESSION":"%s"}`, rec.session)))
	got := <-done
	if got.err != nil || got.code != http.StatusOK || got.body.Capture == nil {
		t.Fatalf("capture request answered %d %+v: %v", got.code, got.body, got.err)
	}

	media, err := net.Dial("tcp", r.n9mAddr)
	if err != nil {
		t.Fatal(err)
	}
	defer media.Close()
	writeN9MFrame(t, media, []byte(fmt.Sprintf(
		`{"MODULE":"CERTIFICATE","OPERATION":"CREATESTREAM","PARAMETER":{"STREAMNAME":"other-stream"},"SESSION":"%s"}`,
		rec.session)))
	_ = media.SetReadDeadline(time.Now().Add(time.Second))
	if _, err := media.Read(make([]byte, 1)); err == nil {
		t.Fatal("a non-matching stream name was answered")
	} else if nerr, ok := err.(net.Error); ok && nerr.Timeout() {
		t.Fatalf("a non-matching stream name was kept open: %v", err)
	}
	time.Sleep(50 * time.Millisecond)
	if b, err := os.ReadFile(*got.body.Capture); err == nil && len(b) != 0 {
		t.Fatalf("a non-matching stream name wrote %q to %q", b, *got.body.Capture)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, err := os.Stat(*got.body.Capture); os.IsNotExist(err) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("an unclaimed capture file %q was not removed after expiry", *got.body.Capture)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
