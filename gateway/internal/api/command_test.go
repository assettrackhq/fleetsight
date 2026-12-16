package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/assettrackhq/fleetsight/gateway/internal/api"
	"github.com/assettrackhq/fleetsight/gateway/internal/device"
)

type fakeCommander struct {
	ans device.Answer
	err error
}

func (f fakeCommander) Do(ctx context.Context, ident string, c device.Command) (device.Answer, error) {
	return f.ans, f.err
}

func TestTheCommandRouteReturnsTheAnswerOrTheFailureCode(t *testing.T) {
	tests := []struct {
		name string
		fake fakeCommander
		body string
		code int
		errc string
	}{
		{name: "answered", fake: fakeCommander{ans: device.Answer{Text: "INI:ok", RttMs: 12}}, body: `{"name":"reboot"}`, code: http.StatusOK},
		{name: "not connected", fake: fakeCommander{err: device.ErrNotConnected}, body: `{"name":"reboot"}`, code: http.StatusConflict, errc: "not_connected"},
		{name: "unsupported", fake: fakeCommander{err: device.ErrUnsupported}, body: `{"name":"dance"}`, code: http.StatusConflict, errc: "unsupported"},
		{name: "bad properties", fake: fakeCommander{err: device.ErrInvalid}, body: `{"name":"reboot"}`, code: http.StatusBadRequest},
		{name: "no answer", fake: fakeCommander{err: context.DeadlineExceeded}, body: `{"name":"reboot"}`, code: http.StatusGatewayTimeout, errc: "no_answer"},
		{name: "other", fake: fakeCommander{err: errors.New("boom")}, body: `{"name":"reboot"}`, code: http.StatusBadGateway},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(api.Handler(api.Options{Devices: device.Router{tt.fake}}))
			defer srv.Close()
			resp, err := http.Post(srv.URL+"/v1/devices/1001/command", "application/json", bytes.NewBufferString(tt.body))
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			var out map[string]any
			if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
				t.Fatal(err)
			}
			if resp.StatusCode != tt.code {
				t.Fatalf("status = %d, want %d: %v", resp.StatusCode, tt.code, out)
			}
			if tt.errc != "" && out["code"] != tt.errc {
				t.Fatalf("code = %v, want %q", out["code"], tt.errc)
			}
			if tt.code == http.StatusOK && out["text"] != "INI:ok" {
				t.Fatalf("answer = %v, want INI:ok", out)
			}
		})
	}
}

func TestPostingACommandReachesTheRouter(t *testing.T) {
	var gotIdent string
	var got device.Command
	srv := httptest.NewServer(api.Handler(api.Options{Devices: device.Router{commanderFunc(func(ctx context.Context, ident string, c device.Command) (device.Answer, error) {
		gotIdent, got = ident, c
		return device.Answer{Text: "ok", RttMs: 3}, nil
	})}}))
	defer srv.Close()
	resp, err := http.Post(srv.URL+"/v1/devices/1001/command", "application/json", bytes.NewBufferString(`{"name":"config.get","properties":{"keys":["1001"]}}`))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	if gotIdent != "1001" || got.Name != "config.get" {
		t.Fatalf("router got ident %q command %+v", gotIdent, got)
	}
}

type commanderFunc func(context.Context, string, device.Command) (device.Answer, error)

func (f commanderFunc) Do(ctx context.Context, ident string, c device.Command) (device.Answer, error) {
	return f(ctx, ident, c)
}
