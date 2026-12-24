package n9mlink

import (
	"context"
	"log/slog"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"
)

func configAnswer(t *testing.T, parameter string) *n9m.Message {
	t.Helper()
	m, err := n9m.Parse([]byte(`{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":` + parameter + `,"SESSION":"s1"}`))
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func TestDecodeRateArrayUsesPositionWhenAnyLCNRepeatsOrIsInvalid(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want map[int]float64
	}{
		{
			name: "repeat across a zero rate",
			raw:  `[{"LCN":1,"FR":0},{"LCN":1,"FR":25}]`,
			want: map[int]float64{2: 25},
		},
		{
			name: "non-positive LCN",
			raw:  `[{"LCN":0,"FR":10},{"LCN":2,"FR":20}]`,
			want: map[int]float64{1: 10, 2: 20},
		},
		{
			name: "distinct positive LCN",
			raw:  `[{"LCN":3,"FR":15}]`,
			want: map[int]float64{3: 15},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := decodeRateArray([]byte(tc.raw))
			if err != nil {
				t.Fatalf("decodeRateArray: %v", err)
			}
			if len(got) != len(tc.want) {
				t.Fatalf("rates %v, want %v", got, tc.want)
			}
			for ch, fps := range tc.want {
				if got[ch] != fps {
					t.Fatalf("channel %d = %v, want %v (rates %v)", ch, got[ch], fps, got)
				}
			}
		})
	}
}

func TestParseChannelFPSKeepsTheStreamThatDecoded(t *testing.T) {
	main, sub, err := parseChannelFPS(configAnswer(t,
		`{"MDVR":{"MAIN":[{"LCN":1,"FR":25}],"AR":{"VEC":[{"LCN":1,"FR":"10"}]}}}`))
	if err != nil {
		t.Fatalf("undecodable AR returned an error: %v", err)
	}
	if main[1] != 25 {
		t.Fatalf("main rates %v, want channel 1 = 25", main)
	}
	if sub != nil {
		t.Fatalf("sub rates %v, want nil for the undecodable AR", sub)
	}

	main, sub, err = parseChannelFPS(configAnswer(t,
		`{"MDVR":{"MAIN":[{"LCN":1,"FR":"25"}],"AR":{"VEC":[{"LCN":1,"FR":10}]}}}`))
	if err != nil {
		t.Fatalf("undecodable MAIN returned an error: %v", err)
	}
	if main != nil {
		t.Fatalf("main rates %v, want nil for the undecodable MAIN", main)
	}
	if sub[1] != 10 {
		t.Fatalf("sub rates %v, want channel 1 = 10", sub)
	}
}

func TestN9MUndecodableSubConfigKeepsMainAndLogsOnce(t *testing.T) {
	capture := &logCapture{}
	old := slog.Default()
	slog.SetDefault(slog.New(capture))
	t.Cleanup(func() { slog.SetDefault(old) })

	r := newLiveRig(t, time.Hour, nil)
	control, _ := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	bad := `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"MAIN":[{"LCN":1,"FR":25}],"AR":{"VEC":[{"LCN":1,"FR":"10"}]}}},"SESSION":"s1"}`
	sendJSON(t, control, bad)
	sendJSON(t, control, bad)

	eventually(t, "the main rate from the answer with a bad sub array", func() bool {
		r.srv.liveMu.Lock()
		ln := r.srv.links[liveIdent]
		r.srv.liveMu.Unlock()
		return ln != nil && ln.fpsForStream(1, false) == 25
	})
	r.srv.liveMu.Lock()
	ln := r.srv.links[liveIdent]
	r.srv.liveMu.Unlock()
	ln.fpsMu.RLock()
	subDifferent := ln.fps[1].sub
	ln.fpsMu.RUnlock()
	if subDifferent != 0 {
		t.Fatalf("undecodable AR set the sub rate to %v", subDifferent)
	}
	logs := capture.matching("n9m ignoring undecodable channel config part")
	if len(logs) != 1 {
		t.Fatalf("undecodable config logs: %+v", logs)
	}
	if logs[0].level != slog.LevelInfo || logs[0].ident != liveIdent {
		t.Fatalf("undecodable config log: %+v", logs[0])
	}
}

func TestN9MConfigAnswersUpdateOnlyTheirStream(t *testing.T) {
	t.Parallel()
	r := newLiveRig(t, time.Hour, nil)
	control, frames := connectLiveRecorder(t, r.addr, r.sessions, liveIdent, "s1")
	linkFPS := func() (float64, float64) {
		r.srv.liveMu.Lock()
		ln := r.srv.links[liveIdent]
		r.srv.liveMu.Unlock()
		if ln == nil {
			return 0, 0
		}
		return ln.fpsForStream(1, false), ln.fpsForStream(1, true)
	}

	sendJSON(t, control, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"MAIN":[{"LCN":1,"FR":25}]}},"SESSION":"s1"}`)
	eventually(t, "the MAIN answer to set the main rate", func() bool {
		main, _ := linkFPS()
		return main == 25
	})
	sendJSON(t, control, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"AR":{"VEC":[{"LCN":1,"FR":10}]}}},"SESSION":"s1"}`)
	eventually(t, "the AR answer to set the sub rate", func() bool {
		_, sub := linkFPS()
		return sub == 10
	})

	startLiveStream(t, r, control, frames, true)
	sessionFPS := func() float64 {
		r.srv.liveMu.Lock()
		defer r.srv.liveMu.Unlock()
		sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
		if sess == nil {
			return 0
		}
		return sess.clock.FPS
	}
	if fps := sessionFPS(); fps != 10 {
		t.Fatalf("sub session uses %v fps, want 10", fps)
	}

	sendJSON(t, control, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"MAIN":[{"LCN":1,"FR":30}]}},"SESSION":"s1"}`)
	eventually(t, "the MAIN answer to update the main rate", func() bool {
		main, _ := linkFPS()
		return main == 30
	})
	time.Sleep(50 * time.Millisecond)
	if fps := sessionFPS(); fps != 10 {
		t.Fatalf("MAIN answer changed the sub session to %v fps, want 10", fps)
	}

	sendJSON(t, control, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"AR":{"VEC":[{"LCN":1,"FR":12}]}}},"SESSION":"s1"}`)
	eventually(t, "the AR answer to update the sub session", func() bool {
		return sessionFPS() == 12
	})
	main, _ := linkFPS()
	if main != 30 {
		t.Fatalf("AR answer changed the main rate to %v, want 30", main)
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, true, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}
