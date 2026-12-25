package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/assettrackhq/routly/gateway/internal/api"
	"github.com/assettrackhq/routly/gateway/internal/live"
)

// The console can ask whether its recorder is still running without starting anything.
func TestAnIdleRecordOrderReadsRecordingState(t *testing.T) {
	streams := live.New(live.Options{Dir: t.TempDir()})
	defer streams.Close()
	handler := api.Handler(api.Options{Token: token, Live: streams})
	r := httptest.NewRequest(http.MethodPost, "/v1/devices/cam/record", strings.NewReader(`{"channel":1,"stop":false}`))
	r.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("idle recording order answered %d: %s", w.Code, w.Body.String())
	}
	var out struct{ Recording bool }
	if err := json.NewDecoder(w.Result().Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	if out.Recording {
		t.Fatal("a camera with no live stream reported a recording")
	}
}
