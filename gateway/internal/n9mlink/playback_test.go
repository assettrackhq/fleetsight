package n9mlink

import (
	"context"
	"fmt"
	"testing"
	"time"
)

func TestN9MPlaybackWindowCrossesRecorderMidnight(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 180)
	loc := time.FixedZone("recorder", 3*3600)

	// The file runs past local midnight and is listed on both days, and the asked
	// window itself crosses midnight.
	records := []string{"20261221235955-20261222000005"}
	from := time.Date(2026, 12, 21, 20, 59, 50, 0, time.UTC) // 23:59:50 local
	to := time.Date(2026, 12, 21, 21, 0, 10, 0, time.UTC)    // 00:00:10 local next day
	done := make(chan error, 1)
	go func() {
		_, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to)
		done <- err
	}()

	wantWindows := []struct{ start, end string }{
		{"20261221235950", "20261221235959"},
		{"20261222000000", "20261222000010"},
	}
	for _, want := range wantWindows {
		req := answerCardFileList(t, control, frames, "s1", loc, records)
		p := paramOf(t, req)
		if p["STARTTIME"] != want.start || p["ENDTIME"] != want.end {
			t.Fatalf("playback list window %v..%v, want %s..%s", p["STARTTIME"], p["ENDTIME"], want.start, want.end)
		}
	}

	order := readJSON(t, frames)
	if order["MODULE"] != "MEDIASTREAMMODEL" || order["OPERATION"] != "REQUESTREMOTEPLAYBACK" {
		t.Fatalf("playback order %v", order)
	}
	p := paramOf(t, order)
	if p["CHANNEL"] != float64(1) || p["STARTTIME"] != "20261221235955" || p["ENDTIME"] != "20261222000005" {
		t.Fatalf("playback parameter %v", p)
	}
	name, _ := p["STREAMNAME"].(string)
	if name == "" {
		t.Fatalf("playback order has no stream name: %v", p)
	}
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, name))
	if err := <-done; err != nil {
		t.Fatalf("Playback: %v", err)
	}

	stopDone := make(chan error, 1)
	go func() { stopDone <- r.srv.StopPlayback(context.Background(), liveIdent, 1) }()
	stopReq := readJSON(t, frames)
	if stopReq["OPERATION"] != "CONTROLREMOTEPLAYBACK" {
		t.Fatalf("stop order %v", stopReq)
	}
	sendJSON(t, control, `{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`)
	if err := <-stopDone; err != nil {
		t.Fatalf("StopPlayback: %v", err)
	}
}
