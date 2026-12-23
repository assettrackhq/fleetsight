package n9mlink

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
	"github.com/assettrackhq/n9m/annexb"

	"github.com/assettrackhq/routly/gateway/internal/admit"
	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/decode"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/rawlog"
	"github.com/assettrackhq/routly/gateway/internal/session"
	"github.com/assettrackhq/routly/gateway/internal/sink"
)

func newCardRig(t *testing.T, loc *time.Location) *liveRig {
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
	if loc == nil {
		loc = time.UTC
	}
	dir := t.TempDir()
	ffmpeg := filepath.Join(t.TempDir(), "ffmpeg")
	script := "#!/bin/sh\nfor a in \"$@\"; do last=\"$a\"; done\n" +
		"d=$(dirname \"$last\")\necho \"$@\" > \"$d/args\"\ncat > \"$d/fed.h264\"\ntouch \"$last\"\n"
	if err := os.WriteFile(ffmpeg, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	streams := live.New(live.Options{Dir: dir, FFmpeg: ffmpeg, Linger: time.Minute})
	t.Cleanup(func() { _ = streams.Close() })
	allow := &admit.Allowlist{Fixed: []string{liveIdent}}
	sessions := session.New(out, time.Minute, time.Now)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	srv := New(Options{
		MediaAddr: liveMediaAddr,
		Decoder:   &decode.Decoder{Loc: loc, Clocks: books, Now: time.Now}, Sink: out, Raw: raw, Allow: allow,
		PreAuthTimeout: 5 * time.Second, SessionIdle: time.Minute, ActivityReport: time.Minute,
		Sessions: sessions, Live: streams, CommandWait: 8 * time.Second,
	})
	srv.liveEvery = time.Hour
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })
	return &liveRig{srv: srv, addr: l.Addr().String(), streams: streams, dir: dir, allow: allow, sessions: sessions}
}

func sendRecorderOffset(t *testing.T, r *liveRig, control net.Conn, session string, minutes int) {
	t.Helper()
	sendJSON(t, control, fmt.Sprintf(
		`{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":%d,"TIMEZ":"%dD"}}},"SESSION":%q}`,
		minutes, minutes/60, session))
	eventually(t, "the recorder clock offset to be stored", func() bool {
		r.srv.liveMu.Lock()
		ln := r.srv.links[liveIdent]
		r.srv.liveMu.Unlock()
		if ln == nil {
			return false
		}
		offset, ok := ln.recorderClock()
		return ok && offset == minutes
	})
}

func TestParseChannelOffsetReadsTimePOFS(t *testing.T) {
	m, err := n9m.Parse([]byte(`{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":` +
		`{"MDVR":{"MAIN":[{"LCN":1,"FR":25}],"TIMEP":{"DATEM":1,"OFS":180,"TIMEZ":"180D"}}},"SESSION":"s1"}`))
	if err != nil {
		t.Fatal(err)
	}
	offset, ok, err := parseChannelOffset(m)
	if err != nil || !ok || offset != 180 {
		t.Fatalf("nested TIMEP.OFS = %d, %v, %v; want 180, true, nil", offset, ok, err)
	}

	// The separate AR GET carries no TIMEP, so it must not overwrite the known offset.
	ar, err := n9m.Parse([]byte(`{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":` +
		`{"MDVR":{"AR":{"VEC":[{"LCN":1,"FR":10}]}}},"SESSION":"s1"}`))
	if err != nil {
		t.Fatal(err)
	}
	if offset, ok, err := parseChannelOffset(ar); err != nil || ok || offset != 0 {
		t.Fatalf("AR answer OFS = %d, %v, %v; want 0, false, nil", offset, ok, err)
	}
	if offset, ok, err := parseChannelOffset(configAnswer(t, `{"MDVR":{"TIMEP":{"OFS":-300}}}`)); err != nil || !ok || offset != -300 {
		t.Fatalf("negative OFS = %d, %v, %v; want -300, true, nil", offset, ok, err)
	}
}

func TestN9MConfigAnswerStoresRecorderClockOffset(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, _ := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 180)
}

func TestN9MCardRequestBeforeOffsetKnownIsRefused(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	from := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 21, 12, 30, 0, 0, time.UTC)

	if _, err := r.srv.ListCard(context.Background(), liveIdent, 0, from, to); !errors.Is(err, ErrClockUnknown) {
		t.Fatalf("ListCard before OFS known returned %v, want ErrClockUnknown", err)
	}
	if _, err := r.srv.Calendar(context.Background(), liveIdent, 0, from); !errors.Is(err, ErrClockUnknown) {
		t.Fatalf("Calendar before OFS known returned %v, want ErrClockUnknown", err)
	}
	if _, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to); !errors.Is(err, ErrClockUnknown) {
		t.Fatalf("Playback before OFS known returned %v, want ErrClockUnknown", err)
	}
	_ = control.SetReadDeadline(time.Now().Add(100 * time.Millisecond))
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("a card order went out before OFS was known: %s", payload)
	}
}

func paramOf(t *testing.T, m map[string]any) map[string]any {
	t.Helper()
	p, ok := m["PARAMETER"].(map[string]any)
	if !ok {
		t.Fatalf("%s has no PARAMETER: %v", m["OPERATION"], m)
	}
	return p
}

func fileListAnswer(session string, serial any, records ...string) string {
	n := len(records)
	zeros := make([]string, n)
	ones := make([]string, n)
	sizes := make([]string, n)
	stamps := make([]string, n)
	for i := range n {
		zeros[i] = "0"
		ones[i] = "1"
		sizes[i] = "123"
		stamps[i] = "200"
	}
	return fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"%s","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":[%s],"RECORDCHANNEL":[%s],"RECORDID":[%s],"RECORDSIZE":[%s],`+
		`"FILETYPE":[%s],"LOCK":[%s],"AT":[%s],"STAMPID":[%s],"STREAMTYPE":[%s],`+
		`"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`,
		session, serial, quoteCSV(records), strings.Join(zeros, ","),
		quoteCSV(records), strings.Join(sizes, ","), strings.Join(ones, ","),
		strings.Join(zeros, ","), strings.Join(zeros, ","), strings.Join(stamps, ","),
		strings.Join(ones, ","))
}

func quoteCSV(items []string) string {
	q := make([]string, len(items))
	for i, s := range items {
		q[i] = fmt.Sprintf("%q", s)
	}
	return strings.Join(q, ",")
}

// answerCardFileList reads one QUERYFILELIST order and answers like the recorder:
// only a window whose STARTTIME and ENDTIME fall on the same recorder-local day
// returns the fixture records overlapping that window; a cross-day window answers
// empty, as the recorder does.
func answerCardFileList(t *testing.T, control net.Conn, frames *n9m.FrameReader,
	session string, loc *time.Location, records []string) map[string]any {
	t.Helper()
	req := readJSON(t, frames)
	if req["MODULE"] != "STORM" || req["OPERATION"] != "QUERYFILELIST" || req["SESSION"] != session {
		t.Fatalf("file list order %v", req)
	}
	p := paramOf(t, req)
	start, _ := p["STARTTIME"].(string)
	end, _ := p["ENDTIME"].(string)
	var reply []string
	if len(start) == 14 && len(end) == 14 && start[:8] == end[:8] {
		qFrom, err := n9m.ParseTime(start, loc)
		if err != nil {
			t.Fatal(err)
		}
		qTo, err := n9m.ParseTime(end, loc)
		if err != nil {
			t.Fatal(err)
		}
		for _, span := range records {
			parts := strings.Split(span, "-")
			if len(parts) != 2 {
				t.Fatalf("fixture record %q is not start-end", span)
			}
			rFrom, err := n9m.ParseTime(parts[0], loc)
			if err != nil {
				t.Fatal(err)
			}
			rTo, err := n9m.ParseTime(parts[1], loc)
			if err != nil {
				t.Fatal(err)
			}
			if rTo.Before(qFrom) || rFrom.After(qTo) {
				continue
			}
			reply = append(reply, span)
		}
	}
	sendJSON(t, control, fileListAnswer(session, p["SERIAL"], reply...))
	return req
}

func TestN9MListCardMapsFileListToClipsInUtc(t *testing.T) {
	// Decoder.Loc is deliberately not UTC+3: card times follow the recorder's OFS,
	// not the decoder's local zone.
	r := newCardRig(t, time.FixedZone("UTC-5", -5*3600))
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 180)

	from := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 21, 12, 30, 0, 0, time.UTC)
	type result struct {
		clips []CardClip
		err   error
	}
	done := make(chan result, 1)
	go func() {
		clips, err := r.srv.ListCard(context.Background(), liveIdent, 0, from, to)
		done <- result{clips, err}
	}()
	req := readJSON(t, frames)
	if req["MODULE"] != "STORM" || req["OPERATION"] != "QUERYFILELIST" || req["SESSION"] != "s1" {
		t.Fatalf("file list order %v", req)
	}
	p := paramOf(t, req)
	if p["STARTTIME"] != "20261221150000" || p["ENDTIME"] != "20261221153000" {
		t.Fatalf("window went out as %v to %v, want 15:00 to 15:30 device-local", p["STARTTIME"], p["ENDTIME"])
	}
	if p["CHANNEL"] != float64(65535) || p["STREAMTYPE"] != float64(1) ||
		p["FILETYPE"] != float64(65535) || p["RFSTORAGE"] != float64(0) {
		t.Fatalf("file list parameter %v", p)
	}
	serial := p["SERIAL"]
	answer := fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221151024-20261221151300","20261221140514-20261221140544"],`+
		`"RECORDCHANNEL":[0,1],"RECORDID":["0-0-58","0-0-57"],"RECORDSIZE":[129141120,64334656],`+
		`"FILETYPE":[1,1],"LOCK":[0,0],"AT":[0,0],"STAMPID":[202,200],"STREAMTYPE":[1,1],`+
		`"LASTRECORD":1,"SENDFILECOUNT":2,"SENDTIME":1}}`, serial)
	sendJSON(t, control, answer)

	got := <-done
	if got.err != nil {
		t.Fatalf("ListCard: %v", got.err)
	}
	if len(got.clips) != 2 {
		t.Fatalf("clips %+v", got.clips)
	}
	var camera1, camera2 *CardClip
	for i := range got.clips {
		switch got.clips[i].Channel {
		case 1:
			camera1 = &got.clips[i]
		case 2:
			camera2 = &got.clips[i]
		}
	}
	if camera1 == nil || camera2 == nil {
		t.Fatalf("clips %+v, want channels 1 and 2", got.clips)
	}
	if camera1.SizeBytes != 129141120 ||
		camera1.From.UTC().Format(time.RFC3339) != "2026-12-21T12:10:24Z" ||
		camera1.To.UTC().Format(time.RFC3339) != "2026-12-21T12:13:00Z" {
		t.Fatalf("camera 1 clip %+v", *camera1)
	}
	if camera2.From.UTC().Format(time.RFC3339) != "2026-12-21T11:05:14Z" {
		t.Fatalf("camera 2 clip %+v", *camera2)
	}

	// A single-channel query sends that camera's bit and filters the answer to it.
	done = make(chan result, 1)
	go func() {
		clips, err := r.srv.ListCard(context.Background(), liveIdent, 2, from, to)
		done <- result{clips, err}
	}()
	req = readJSON(t, frames)
	p = paramOf(t, req)
	if p["CHANNEL"] != float64(2) {
		t.Fatalf("channel 2 query sent CHANNEL %v, want 2", p["CHANNEL"])
	}
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221151024-20261221151300","20261221151024-20261221151301"],`+
		`"RECORDCHANNEL":[0,1],"RECORDID":["0-0-58","0-0-59"],"RECORDSIZE":[10,20],`+
		`"FILETYPE":[1,1],"LOCK":[0,0],"AT":[0,0],"STAMPID":[1,1],"STREAMTYPE":[1,1],`+
		`"LASTRECORD":1,"SENDFILECOUNT":2,"SENDTIME":1}}`, p["SERIAL"]))
	got = <-done
	if got.err != nil || len(got.clips) != 1 || got.clips[0].Channel != 2 || got.clips[0].SizeBytes != 20 {
		t.Fatalf("channel 2 ListCard: %+v, %v", got.clips, got.err)
	}
}

func TestN9MListCardSplitsRecorderDaysAndDropsMidnightDuplicate(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 180)
	loc := time.FixedZone("recorder", 3*3600)

	records := []string{
		"20261221010000-20261221011000", // day 1
		"20261221235950-20261222000010", // runs past midnight, listed on days 1 and 2
		"20261222020000-20261222030000", // day 2
		"20261223040000-20261223050000", // day 3
	}
	from := time.Date(2026, 12, 20, 21, 30, 0, 0, time.UTC) // Dec 21 00:30 local
	to := time.Date(2026, 12, 23, 20, 30, 0, 0, time.UTC)   // Dec 23 23:30 local
	type result struct {
		clips []CardClip
		err   error
	}
	done := make(chan result, 1)
	go func() {
		clips, err := r.srv.ListCard(context.Background(), liveIdent, 0, from, to)
		done <- result{clips, err}
	}()

	wantWindows := []struct{ start, end string }{
		{"20261221003000", "20261221235959"},
		{"20261222000000", "20261222235959"},
		{"20261223000000", "20261223233000"},
	}
	for _, want := range wantWindows {
		req := answerCardFileList(t, control, frames, "s1", loc, records)
		p := paramOf(t, req)
		if p["STARTTIME"] != want.start || p["ENDTIME"] != want.end {
			t.Fatalf("day order window %v..%v, want %s..%s", p["STARTTIME"], p["ENDTIME"], want.start, want.end)
		}
	}

	got := <-done
	if got.err != nil {
		t.Fatalf("ListCard: %v", got.err)
	}
	if len(got.clips) != len(records) {
		t.Fatalf("clips %+v, want %d unique clips", got.clips, len(records))
	}
	counts := map[string]int{}
	for _, clip := range got.clips {
		counts[clip.ID]++
	}
	for _, span := range records {
		if counts[span] != 1 {
			t.Fatalf("clip %s appeared %d times in %+v", span, counts[span], got.clips)
		}
	}
	for i := 1; i < len(got.clips); i++ {
		if got.clips[i].From.Before(got.clips[i-1].From) {
			t.Fatalf("clips out of order: %+v", got.clips)
		}
	}
}

func TestMergeCardClipsKeepsDistinctFilesAndDropsExactRepeats(t *testing.T) {
	from := time.Date(2026, 12, 21, 23, 0, 0, 0, time.UTC)
	to := from.Add(time.Hour)
	main := CardClip{Channel: 1, From: from, To: to, Stream: 1, SizeBytes: 100, ID: "main"}
	sub := CardClip{Channel: 1, From: from, To: to, Stream: 2, SizeBytes: 50, ID: "sub"}
	shorter := CardClip{Channel: 1, From: from, To: to.Add(-time.Minute), Stream: 1, SizeBytes: 100, ID: "short"}

	got := mergeCardClips([]CardClip{main, sub, shorter, main})
	if len(got) != 3 {
		t.Fatalf("mergeCardClips kept %d clips %+v, want 3 distinct files", len(got), got)
	}
	counts := map[string]int{}
	for _, clip := range got {
		counts[clip.ID]++
	}
	for _, id := range []string{"main", "sub", "short"} {
		if counts[id] != 1 {
			t.Fatalf("clip %s appeared %d times in %+v", id, counts[id], got)
		}
	}
}

func TestN9MListCardRefusesWindowOverMaxDays(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 180)

	// Dec 1 through Dec 8 local is an eight-day window, one past maxCardDays.
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := from.Add(7 * 24 * time.Hour)
	if _, err := r.srv.ListCard(context.Background(), liveIdent, 0, from, to); !errors.Is(err, ErrCardWindowTooLong) {
		t.Fatalf("ListCard over 8 days returned %v, want ErrCardWindowTooLong", err)
	}
	_ = control.SetReadDeadline(time.Now().Add(100 * time.Millisecond))
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("an over-long card window sent %s", payload)
	}
}

func TestN9MListCardCancelledContextStopsBeforeNextDay(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 0)

	from := time.Date(2026, 12, 21, 0, 30, 0, 0, time.UTC)
	to := time.Date(2026, 12, 23, 20, 30, 0, 0, time.UTC)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	type result struct {
		clips []CardClip
		err   error
	}
	done := make(chan result, 1)
	go func() {
		clips, err := r.srv.ListCard(ctx, liveIdent, 0, from, to)
		done <- result{clips, err}
	}()

	req := readJSON(t, frames)
	if req["OPERATION"] != "QUERYFILELIST" {
		t.Fatalf("first order %v, want QUERYFILELIST", req)
	}
	cancel()

	select {
	case got := <-done:
		if !errors.Is(got.err, context.Canceled) {
			t.Fatalf("cancelled ListCard returned %v, want context.Canceled", got.err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("cancelled ListCard did not return")
	}
	_ = control.SetReadDeadline(time.Now().Add(150 * time.Millisecond))
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("a cancelled card listing asked for the next day: %s", payload)
	}
}

func TestN9MCalendarSendsOffsetAndReadsDays(t *testing.T) {
	r := newCardRig(t, time.FixedZone("UTC-5", -5*3600))
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 180)

	type result struct {
		days []CalendarDay
		err  error
	}
	done := make(chan result, 1)
	go func() {
		days, err := r.srv.Calendar(context.Background(), liveIdent, 0, time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC))
		done <- result{days, err}
	}()
	req := readJSON(t, frames)
	if req["MODULE"] != "STORM" || req["OPERATION"] != "GETCALENDAR" {
		t.Fatalf("calendar order %v", req)
	}
	p := paramOf(t, req)
	if p["CALENDARTYPE"] != float64(2) || p["CHANNEL"] != float64(65535) ||
		p["TIMEZONEOFFSET"] != float64(180) || p["STREAMTYPE"] != float64(1) ||
		p["FILETYPE"] != float64(65535) || p["RFSTORAGE"] != float64(0) || p["SERIAL"] == nil {
		t.Fatalf("calendar parameter %v", p)
	}
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"GETCALENDAR","SESSION":"s1","RESPONSE":{`+
		`"CALENDER":["2026122100000001","2026122200000000"],"COUNT":2,`+
		`"ERRORCAUSE":"SUCCESS","ERRORCODE":0,"SERIAL":%v}}`, p["SERIAL"]))
	got := <-done
	if got.err != nil || len(got.days) != 2 || got.days[0].Date != "20261221" ||
		got.days[0].Flags != "00000001" || got.days[1].Flags != "00000000" {
		t.Fatalf("calendar days %+v, %v", got.days, got.err)
	}

	// ERRORCODE 42 (missing SERIAL/TIMEZONEOFFSET) is a refusal the caller can see.
	done = make(chan result, 1)
	go func() {
		days, err := r.srv.Calendar(context.Background(), liveIdent, 0, time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC))
		done <- result{days, err}
	}()
	req = readJSON(t, frames)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"GETCALENDAR","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":42,"ERRORCAUSE":"MISSING PARAMETER","SERIAL":%v}}`, paramOf(t, req)["SERIAL"]))
	got = <-done
	var refusal *RefusalError
	if !errors.As(got.err, &refusal) || refusal.ErrorCode != 42 {
		t.Fatalf("calendar refusal %v", got.err)
	}
}

func TestN9MPlaybackUsesFileBoundariesAndFramedMedia(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 0)

	from := time.Date(2026, 12, 21, 15, 10, 24, 0, time.UTC)
	to := time.Date(2026, 12, 21, 15, 10, 26, 0, time.UTC)
	type result struct {
		name string
		err  error
	}
	started := make(chan result, 1)
	go func() {
		name, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to)
		started <- result{name, err}
	}()

	listReq := readJSON(t, frames)
	if listReq["OPERATION"] != "QUERYFILELIST" {
		t.Fatalf("first frame %v, want QUERYFILELIST", listReq)
	}
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221151024-20261221151026"],"RECORDCHANNEL":[0],"RECORDID":["0-0-58"],`+
		`"RECORDSIZE":[1234],"FILETYPE":[1],"LOCK":[0],"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],`+
		`"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`, paramOf(t, listReq)["SERIAL"]))

	order := readJSON(t, frames)
	if order["MODULE"] != "MEDIASTREAMMODEL" || order["OPERATION"] != "REQUESTREMOTEPLAYBACK" {
		t.Fatalf("playback order %v", order)
	}
	p := paramOf(t, order)
	if p["CHANNEL"] != float64(1) || p["STARTTIME"] != "20261221151024" ||
		p["ENDTIME"] != "20261221151026" || p["IPANDPORT"] != liveMediaAddr ||
		p["STREAMTYPE"] != float64(1) || p["VIDEOTYPE"] != float64(2) || p["PBST"] != float64(0) {
		t.Fatalf("playback order parameter %v", p)
	}
	name, _ := p["STREAMNAME"].(string)
	prefix := "7_" + liveIdent + "_1_"
	if !strings.HasPrefix(name, prefix) || len(name) != len(prefix)+6 {
		t.Fatalf("playback stream name %q is not a 7_ name with a suffix", name)
	}
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, name))
	got := <-started
	if got.err != nil || got.name != name {
		t.Fatalf("Playback: %q %v", got.name, got.err)
	}

	media := openMediaConnection(t, r.addr, name)
	key := n9mMediaPictureFrame(t, true, append([]byte{
		0, 0, 0, 1, 0x67, 0x42, 0x00, 0x1f,
		0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80,
		0, 0, 0, 1, 0x65,
	}, []byte("PLAY-KEY")...))
	// The server closes the media socket once it has read the segment's pictures, so the
	// whole stream including the overflow goes out in one write: a write per picture races
	// that close, and the overflow is never read either way.
	var stream bytes.Buffer
	stream.Write(key)
	for i := 1; i <= 35; i++ {
		stream.Write(n9mMediaPictureFrame(t, false, append([]byte{0, 0, 0, 1, 0x41}, []byte(fmt.Sprintf("P%02d", i))...)))
	}
	if _, err := media.Write(stream.Bytes()); err != nil {
		t.Fatal(err)
	}
	// The two-second file is 30 pictures at the default 15 fps; the writer sees the
	// opening key frame and the pictures within the record, never the overflow.
	fedPath := filepath.Join(r.dir, liveIdent, "1", "fed.h264")
	eventually(t, "the playback writer to be fed", func() bool {
		_, err := os.Stat(fedPath)
		return err == nil
	})
	// The recorder is asked to stop once the segment's read ends.
	var stop map[string]any
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		_ = control.SetReadDeadline(time.Now().Add(time.Second))
		payload, err := frames.Next()
		if err != nil {
			break
		}
		m, err := n9m.Parse(payload)
		if err != nil {
			t.Fatal(err)
		}
		if m.Operation == n9m.OpControlRemotePlayback {
			if err := json.Unmarshal(payload, &stop); err != nil {
				t.Fatal(err)
			}
			break
		}
	}
	if stop == nil {
		t.Fatal("playback was never told to stop")
	}
	sp := paramOf(t, stop)
	if sp["CHANNEL"] != float64(1) || sp["PALYBACKCMD"] != float64(0) ||
		sp["PT"] != float64(4) || sp["STREAMNAME"] != name {
		t.Fatalf("stop parameter %v", sp)
	}
	// ERRORCODE 40 NO TASK is the recorder's normal answer when playback already ended.
	if err := func() error {
		sendJSON(t, control, fmt.Sprintf(`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK",`+
			`"SESSION":"s1","RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK","STREAMNAME":%q}}`, name))
		return nil
	}(); err != nil {
		t.Fatal(err)
	}
	if err := r.srv.StopPlayback(context.Background(), liveIdent, 1); err != nil {
		t.Fatalf("StopPlayback: %v", err)
	}
	var fed []byte
	eventually(t, "the writer to flush the played pictures", func() bool {
		b, err := os.ReadFile(fedPath)
		if err != nil || !bytes.Contains(b, []byte("P20")) {
			return false
		}
		fed = b
		return true
	})
	if bytes.Contains(fed, []byte("P30")) {
		t.Fatalf("the writer was fed past the end of the record: %q", string(fed))
	}
}

func TestN9MPlaybackTaskFullRetriesWithFreshStreamName(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 0)
	from := time.Date(2026, 12, 21, 15, 10, 24, 0, time.UTC)
	to := time.Date(2026, 12, 21, 15, 10, 26, 0, time.UTC)
	started := make(chan error, 1)
	go func() {
		_, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to)
		started <- err
	}()
	listReq := readJSON(t, frames)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,"RECORD":["20261221151024-20261221151026"],`+
		`"RECORDCHANNEL":[0],"RECORDID":["0-0-58"],"RECORDSIZE":[1234],"FILETYPE":[1],"LOCK":[0],`+
		`"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`,
		paramOf(t, listReq)["SERIAL"]))
	first := paramOf(t, readJSON(t, frames))
	first["need"] = nil
	name1, _ := first["STREAMNAME"].(string)
	sendJSON(t, control, `{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":26,"ERRORCAUSE":"TASK FULL"}}`)
	second := paramOf(t, readJSON(t, frames))
	name2, _ := second["STREAMNAME"].(string)
	if name1 == "" || name2 == "" || name1 == name2 {
		t.Fatalf("TASK FULL retry stream names %q then %q", name1, name2)
	}
	sendJSON(t, control, `{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS"}}`)
	if err := <-started; err != nil {
		t.Fatalf("Playback after TASK FULL: %v", err)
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

func TestN9MListCardCollectsPages(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 0)

	from := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	to := time.Date(2026, 12, 21, 12, 30, 0, 0, time.UTC)
	type result struct {
		clips []CardClip
		err   error
	}
	done := make(chan result, 1)
	go func() {
		clips, err := r.srv.ListCard(context.Background(), liveIdent, 0, from, to)
		done <- result{clips, err}
	}()
	req := readJSON(t, frames)
	serial := paramOf(t, req)["SERIAL"]
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221120500-20261221120510"],"RECORDCHANNEL":[0],`+
		`"RECORDID":["0-0-1"],"RECORDSIZE":[10],"FILETYPE":[1],"LOCK":[0],`+
		`"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],"LASTRECORD":0,"SENDFILECOUNT":1,"SENDTIME":1}}`, serial))
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221120000-20261221120020"],"RECORDCHANNEL":[0],`+
		`"RECORDID":["0-0-2"],"RECORDSIZE":[20],"FILETYPE":[1],"LOCK":[0],`+
		`"AT":[0],"STAMPID":[2],"STREAMTYPE":[1],"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":2}}`, serial))
	got := <-done
	if got.err != nil || len(got.clips) != 2 {
		t.Fatalf("paged ListCard: %+v, %v", got.clips, got.err)
	}
	if got.clips[0].From.UTC().Format("150405") != "120000" ||
		got.clips[1].From.UTC().Format("150405") != "120500" {
		t.Fatalf("paged clips out of order or missing: %+v", got.clips)
	}

	// A missing LASTRECORD is treated as the last page.
	done = make(chan result, 1)
	go func() {
		clips, err := r.srv.ListCard(context.Background(), liveIdent, 0, from, to)
		done <- result{clips, err}
	}()
	req = readJSON(t, frames)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221120100-20261221120110"],"RECORDCHANNEL":[0],`+
		`"RECORDID":["0-0-3"],"RECORDSIZE":[30],"FILETYPE":[1],"LOCK":[0],`+
		`"AT":[0],"STAMPID":[3],"STREAMTYPE":[1]}}`, paramOf(t, req)["SERIAL"]))
	got = <-done
	if got.err != nil || len(got.clips) != 1 || got.clips[0].SizeBytes != 30 {
		t.Fatalf("ListCard without LASTRECORD: %+v, %v", got.clips, got.err)
	}
}

func TestN9MPlaybackClipsSegmentToAskedWindow(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 0)

	from := time.Date(2026, 12, 21, 15, 10, 30, 0, time.UTC)
	to := time.Date(2026, 12, 21, 15, 10, 35, 0, time.UTC)
	done := make(chan error, 1)
	go func() {
		_, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to)
		done <- err
	}()
	listReq := readJSON(t, frames)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221151024-20261221151300"],"RECORDCHANNEL":[0],`+
		`"RECORDID":["0-0-58"],"RECORDSIZE":[1234],"FILETYPE":[1],"LOCK":[0],`+
		`"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`,
		paramOf(t, listReq)["SERIAL"]))
	order := readJSON(t, frames)
	p := paramOf(t, order)
	if p["STARTTIME"] != "20261221151030" || p["ENDTIME"] != "20261221151035" {
		t.Fatalf("playback asked %v..%v, want the clipped window 15:10:30..15:10:35", p["STARTTIME"], p["ENDTIME"])
	}
	name, _ := p["STREAMNAME"].(string)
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

func TestN9MPlaybackConcurrentStartStopsOldSession(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 0)

	from := time.Date(2026, 12, 21, 15, 10, 24, 0, time.UTC)
	to := time.Date(2026, 12, 21, 15, 10, 26, 0, time.UTC)
	start := func() (string, error) {
		done := make(chan struct {
			name string
			err  error
		}, 1)
		go func() {
			name, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to)
			done <- struct {
				name string
				err  error
			}{name, err}
		}()
		listReq := readJSON(t, frames)
		if listReq["OPERATION"] != "QUERYFILELIST" {
			return "", fmt.Errorf("first order %v, want QUERYFILELIST", listReq)
		}
		sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
			`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
			`"RECORD":["20261221151024-20261221151026"],"RECORDCHANNEL":[0],`+
			`"RECORDID":["0-0-58"],"RECORDSIZE":[1234],"FILETYPE":[1],"LOCK":[0],`+
			`"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`,
			paramOf(t, listReq)["SERIAL"]))
		order := readJSON(t, frames)
		name, _ := paramOf(t, order)["STREAMNAME"].(string)
		sendJSON(t, control, fmt.Sprintf(`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
			`"SESSION":"s1","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, name))
		got := <-done
		return got.name, got.err
	}
	first, err := start()
	if err != nil {
		t.Fatalf("first Playback: %v", err)
	}

	secondDone := make(chan struct {
		name string
		err  error
	}, 1)
	go func() {
		name, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to)
		secondDone <- struct {
			name string
			err  error
		}{name, err}
	}()
	stopOld := readJSON(t, frames)
	if stopOld["OPERATION"] != "CONTROLREMOTEPLAYBACK" {
		t.Fatalf("second start sent %v before stopping the old stream", stopOld)
	}
	if sp := paramOf(t, stopOld); sp["STREAMNAME"] != first {
		t.Fatalf("second start stopped %v, want %q", sp["STREAMNAME"], first)
	}
	sendJSON(t, control, `{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`)
	listReq := readJSON(t, frames)
	if listReq["OPERATION"] != "QUERYFILELIST" {
		t.Fatalf("second start after stop sent %v, want QUERYFILELIST", listReq)
	}
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221151024-20261221151026"],"RECORDCHANNEL":[0],`+
		`"RECORDID":["0-0-58"],"RECORDSIZE":[1234],"FILETYPE":[1],"LOCK":[0],`+
		`"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`,
		paramOf(t, listReq)["SERIAL"]))
	order := readJSON(t, frames)
	second, _ := paramOf(t, order)["STREAMNAME"].(string)
	if second == "" || second == first {
		t.Fatalf("second playback stream name %q, want a fresh name other than %q", second, first)
	}
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, second))
	got := <-secondDone
	if got.err != nil || got.name != second {
		t.Fatalf("second Playback: %q %v", got.name, got.err)
	}
	stopDone := make(chan error, 1)
	go func() { stopDone <- r.srv.StopPlayback(context.Background(), liveIdent, 1) }()
	stopReq := readJSON(t, frames)
	if stopReq["OPERATION"] != "CONTROLREMOTEPLAYBACK" {
		t.Fatalf("final stop order %v", stopReq)
	}
	sendJSON(t, control, `{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`)
	if err := <-stopDone; err != nil {
		t.Fatalf("StopPlayback: %v", err)
	}
}

func TestN9MPlaybackSlowDialStopsOldStreamBeforeRetry(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 0)

	from := time.Date(2026, 12, 21, 15, 10, 24, 0, time.UTC)
	to := time.Date(2026, 12, 21, 15, 10, 26, 0, time.UTC)
	done := make(chan error, 1)
	go func() {
		_, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to)
		done <- err
	}()
	listReq := readJSON(t, frames)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221151024-20261221151026"],"RECORDCHANNEL":[0],`+
		`"RECORDID":["0-0-58"],"RECORDSIZE":[1234],"FILETYPE":[1],"LOCK":[0],`+
		`"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`,
		paramOf(t, listReq)["SERIAL"]))
	first := readJSON(t, frames)
	name1, _ := paramOf(t, first)["STREAMNAME"].(string)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, name1))
	if err := <-done; err != nil {
		t.Fatalf("Playback: %v", err)
	}

	// No media connection dials; after playbackDialWait the old order is stopped
	// before the segment is ordered again under a new stream name.
	stopOld := readJSON(t, frames)
	if stopOld["OPERATION"] != "CONTROLREMOTEPLAYBACK" {
		t.Fatalf("retry sent %v, want CONTROLREMOTEPLAYBACK for the withdrawn stream", stopOld)
	}
	if sp := paramOf(t, stopOld); sp["STREAMNAME"] != name1 {
		t.Fatalf("retry stopped %v, want %q", sp["STREAMNAME"], name1)
	}
	sendJSON(t, control, `{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`)
	second := readJSON(t, frames)
	if second["OPERATION"] != "REQUESTREMOTEPLAYBACK" {
		t.Fatalf("retry sent %v, want REQUESTREMOTEPLAYBACK", second)
	}
	name2, _ := paramOf(t, second)["STREAMNAME"].(string)
	if name2 == "" || name2 == name1 {
		t.Fatalf("retry stream name %q, want a fresh name other than %q", name2, name1)
	}
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, name2))
	stopDone := make(chan error, 1)
	go func() { stopDone <- r.srv.StopPlayback(context.Background(), liveIdent, 1) }()
	stopReq := readJSON(t, frames)
	if stopReq["OPERATION"] != "CONTROLREMOTEPLAYBACK" {
		t.Fatalf("final stop order %v", stopReq)
	}
	sendJSON(t, control, `{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`)
	if err := <-stopDone; err != nil {
		t.Fatalf("StopPlayback: %v", err)
	}
}

func TestN9MClaimPlaybackStreamKeepsPendingOnRefusal(t *testing.T) {
	allow := &admit.Allowlist{Fixed: []string{liveIdent}}
	srv := &Server{
		links:            map[string]*link{liveIdent: {ident: liveIdent, session: "s1"}},
		playbackSessions: map[playbackKey]*playbackSession{},
		pendingPlaybacks: map[string]*playbackRequest{},
		opts:             Options{Allow: allow},
	}
	sess := &playbackSession{ident: liveIdent, channel: 1, done: make(chan struct{})}
	req := &playbackRequest{
		ident: liveIdent, channel: 1, sessionID: "s1", session: sess,
		streamName: "7_" + liveIdent + "_1_abcdef", done: make(chan struct{}),
	}
	sess.current = req
	sess.streamName = req.streamName
	srv.playbackSessions[playbackKey{liveIdent, 1}] = sess
	srv.pendingPlaybacks[req.streamName] = req

	if _, ok := srv.claimPlaybackStream(req.streamName, "wrong-session"); ok {
		t.Fatal("claim with the wrong session succeeded")
	}
	if srv.pendingPlaybacks[req.streamName] != req {
		t.Fatal("a refused claim removed the pending entry")
	}
	select {
	case <-req.done:
	default:
		t.Fatal("a refused claim did not finish the request")
	}
	if _, ok := srv.claimPlaybackStream(req.streamName, "s1"); !ok {
		t.Fatal("the valid claim was refused after an earlier refused claim")
	}
	if _, still := srv.pendingPlaybacks[req.streamName]; still {
		t.Fatal("a successful claim left the pending entry")
	}
}

func TestN9MPlaybackEndsWhenControlLinkCloses(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 0)

	from := time.Date(2026, 12, 21, 15, 10, 24, 0, time.UTC)
	to := time.Date(2026, 12, 21, 15, 10, 26, 0, time.UTC)
	done := make(chan error, 1)
	go func() {
		_, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to)
		done <- err
	}()
	listReq := readJSON(t, frames)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221151024-20261221151026"],"RECORDCHANNEL":[0],`+
		`"RECORDID":["0-0-58"],"RECORDSIZE":[1234],"FILETYPE":[1],"LOCK":[0],`+
		`"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`,
		paramOf(t, listReq)["SERIAL"]))
	order := readJSON(t, frames)
	name, _ := paramOf(t, order)["STREAMNAME"].(string)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, name))
	if err := <-done; err != nil {
		t.Fatalf("Playback: %v", err)
	}
	media := openMediaConnection(t, r.addr, name)
	playbackDone := r.srv.PlaybackDone(liveIdent, 1)
	_ = control.Close()
	select {
	case <-playbackDone:
	case <-time.After(3 * time.Second):
		t.Fatal("closing the control link left the playback session running")
	}
	_ = media.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := media.Read(make([]byte, 1)); err == nil || errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("the playback media socket stayed open after the control link closed: %v", err)
	}
}

func TestN9MLiveStopLeavesCardPlaybackRunning(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 0)

	from := time.Date(2026, 12, 21, 15, 10, 24, 0, time.UTC)
	to := time.Date(2026, 12, 21, 15, 10, 26, 0, time.UTC)
	done := make(chan error, 1)
	go func() {
		_, err := r.srv.Playback(context.Background(), liveIdent, 1, from, to)
		done <- err
	}()
	listReq := readJSON(t, frames)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"STORM","OPERATION":"QUERYFILELIST","SESSION":"s1","RESPONSE":{`+
		`"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","SERIAL":%v,`+
		`"RECORD":["20261221151024-20261221151026"],"RECORDCHANNEL":[0],`+
		`"RECORDID":["0-0-58"],"RECORDSIZE":[1234],"FILETYPE":[1],"LOCK":[0],`+
		`"AT":[0],"STAMPID":[1],"STREAMTYPE":[1],"LASTRECORD":1,"SENDFILECOUNT":1,"SENDTIME":1}}`,
		paramOf(t, listReq)["SERIAL"]))
	order := readJSON(t, frames)
	name, _ := paramOf(t, order)["STREAMNAME"].(string)
	sendJSON(t, control, fmt.Sprintf(`{"MODULE":"MEDIASTREAMMODEL","OPERATION":"REQUESTREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":0,"ERRORCAUSE":"SUCCESS","STREAMNAME":%q}}`, name))
	if err := <-done; err != nil {
		t.Fatalf("Playback: %v", err)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("Live stop: %v", err)
	}
	if !r.srv.Busy(liveIdent, 1) {
		t.Fatal("stopping live also stopped the card playback")
	}
	_ = control.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("live stop sent %s while a card playback was running", payload)
	}
	_ = control.SetReadDeadline(time.Time{})
	stopDone := make(chan error, 1)
	go func() { stopDone <- r.srv.StopPlayback(context.Background(), liveIdent, 1) }()
	stopReq := readJSON(t, frames)
	if stopReq["OPERATION"] != "CONTROLREMOTEPLAYBACK" {
		t.Fatalf("final stop order %v", stopReq)
	}
	sendJSON(t, control, `{"MODULE":"MEDIASTREAMMODEL","OPERATION":"CONTROLREMOTEPLAYBACK",`+
		`"SESSION":"s1","RESPONSE":{"ERRORCODE":40,"ERRORCAUSE":"NO TASK"}}`)
	if err := <-stopDone; err != nil {
		t.Fatalf("StopPlayback: %v", err)
	}
}

func TestN9MCardWindowAt09UTCAsksRecorderForNoon(t *testing.T) {
	r := newCardRig(t, time.UTC)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	sendRecorderOffset(t, r, control, "s1", 180)

	from := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	to := from.Add(30 * time.Minute)
	type result struct {
		clips []CardClip
		err   error
	}
	done := make(chan result, 1)
	go func() {
		clips, err := r.srv.ListCard(context.Background(), liveIdent, 0, from, to)
		done <- result{clips, err}
	}()
	req := readJSON(t, frames)
	p := paramOf(t, req)
	if p["STARTTIME"] != "20261221120000" || p["ENDTIME"] != "20261221123000" {
		t.Fatalf("09:00 UTC asked as %v..%v, want 12:00..12:30 recorder time", p["STARTTIME"], p["ENDTIME"])
	}
	sendJSON(t, control, fileListAnswer("s1", p["SERIAL"]))
	if got := <-done; got.err != nil {
		t.Fatalf("ListCard: %v", got.err)
	}
}

func playbackFPSServer(t *testing.T, main, sub map[int]float64) *Server {
	t.Helper()
	ln := &link{ident: liveIdent, session: "s1"}
	ln.setFPS(main, sub)
	return &Server{
		links:            map[string]*link{liveIdent: ln},
		playbackSessions: map[playbackKey]*playbackSession{},
	}
}

func TestN9MPlaybackFPSUsesRequestedStream(t *testing.T) {
	srv := playbackFPSServer(t, map[int]float64{1: 25}, map[int]float64{1: 10})
	sub := &playbackSession{ident: liveIdent, channel: 1, stream: n9m.StreamSub}
	main := &playbackSession{ident: liveIdent, channel: 1, stream: n9m.StreamMain}
	if got := srv.playbackFPS(sub); got != 10 {
		t.Fatalf("sub playback uses %v fps, want 10", got)
	}
	if got := srv.playbackFPS(main); got != 25 {
		t.Fatalf("main playback uses %v fps, want 25", got)
	}
}

func TestN9MPlaybackFPSFallsBackToMainOrDefault(t *testing.T) {
	srv := playbackFPSServer(t, map[int]float64{1: 25}, nil)
	sub := &playbackSession{ident: liveIdent, channel: 1, stream: n9m.StreamSub}
	if got := srv.playbackFPS(sub); got != 25 {
		t.Fatalf("sub playback without a sub rate uses %v fps, want the main 25", got)
	}
	srv = playbackFPSServer(t, nil, nil)
	for _, stream := range []n9m.StreamType{n9m.StreamSub, n9m.StreamMain} {
		sess := &playbackSession{ident: liveIdent, channel: 1, stream: stream}
		if got := srv.playbackFPS(sess); got != annexb.DefaultFPS {
			t.Fatalf("stream %v playback without rates uses %v fps, want %v", stream, got, annexb.DefaultFPS)
		}
	}
}

func TestN9MPlaybackFrameClockUsesRequestedStream(t *testing.T) {
	srv := playbackFPSServer(t, map[int]float64{1: 25}, map[int]float64{1: 10})
	sess := &playbackSession{ident: liveIdent, channel: 1, stream: n9m.StreamSub}
	if sess.clock.FPS != 0 {
		t.Fatalf("session starts with clock fps %v, want unknown", sess.clock.FPS)
	}
	if !srv.feedPlaybackFrame(sess, nil, []byte{0, 0, 0, 1, 0x65}, true) {
		t.Fatal("feedPlaybackFrame rejected the key frame")
	}
	if sess.clock.FPS != 10 {
		t.Fatalf("sub playback clock uses %v fps, want 10", sess.clock.FPS)
	}
	other := &playbackSession{ident: liveIdent, channel: 1, stream: n9m.StreamSub}
	if got := srv.playbackFPS(other); got != sess.clock.FPS {
		t.Fatalf("playback clock uses %v fps but playbackFPS uses %v", sess.clock.FPS, got)
	}
}
