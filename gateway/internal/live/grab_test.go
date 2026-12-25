package live

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/assettrackhq/routly/gateway/internal/execstub"
)

func TestGrabTakesOneKeyFrameAndLetsGo(t *testing.T) {
	t.Parallel()
	s := New(Options{Addr: "127.0.0.1:0"})
	got, cancel := s.Grab("2081107352", 1)
	defer cancel()

	s.mu.Lock()
	s.handOver("2081107352/2", []byte{9}, 99) // another channel: not ours
	s.handOver("2081107352/1", []byte{1, 2}, 99)
	s.handOver("2081107352/1", []byte{3}, 99) // the wait is over: nobody to hand it to
	s.mu.Unlock()

	select {
	case f := <-got:
		if string(f.Data) != string([]byte{1, 2}) || f.Codec != 99 {
			t.Fatalf("got %v", f)
		}
	default:
		t.Fatal("no key frame handed over")
	}
	if len(s.grabs) != 0 {
		t.Fatalf("a wait outlived its frame: %v", s.grabs)
	}
}

func TestCancelledGrabIsForgotten(t *testing.T) {
	t.Parallel()
	s := New(Options{Addr: "127.0.0.1:0"})
	_, cancel := s.Grab("1", 1)
	cancel()
	if len(s.grabs) != 0 {
		t.Fatalf("cancel left %v", s.grabs)
	}
}

// A frame that makes ffmpeg complain endlessly still keeps only the end of its error output.
func TestJPEGKeepsOnlyTheEndOfFFmpegErrors(t *testing.T) {
	t.Parallel()
	ffmpeg := filepath.Join(t.TempDir(), "ffmpeg")
	script := "#!/bin/sh\ncat >/dev/null\ni=0\nwhile [ $i -lt 2000 ]; do\n" +
		"echo 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' >&2\n" +
		"i=$((i+1))\ndone\nexit 1\n"
	execstub.Write(t, ffmpeg, script)
	s := New(Options{FFmpeg: ffmpeg})
	_, err := s.JPEG(context.Background(), KeyFrame{Codec: 98, Data: []byte{1}})
	if err == nil {
		t.Fatal("want ffmpeg's failure")
	}
	if len(err.Error()) >= 2*tailBytes {
		t.Fatalf("the error kept %d bytes of ffmpeg output", len(err.Error()))
	}
}

func TestCardKeepsWholePlaylist(t *testing.T) {
	t.Parallel()
	s := New(Options{Dir: t.TempDir()})
	args := func() string {
		s.mu.Lock()
		defer s.mu.Unlock()
		return strings.Join(s.start(nil, "cam", 1, 0).out, " ")
	}
	if a := args(); !strings.Contains(a, "-hls_list_size 6") || !strings.Contains(a, "delete_segments") {
		t.Fatalf("live keeps a sliding window: %s", a)
	}
	s.PlayingCard("cam", 1, true)
	if a := args(); !strings.Contains(a, "-hls_list_size 0") || strings.Contains(a, "delete_segments") {
		t.Fatalf("a card keeps every segment: %s", a)
	}
	// The mark is spent by the stream it was for; the next one is live again.
	if a := args(); !strings.Contains(a, "-hls_list_size 6") {
		t.Fatalf("the mark outlived its stream: %s", a)
	}
}

func TestCardAskedUntilItsStreamOrAStop(t *testing.T) {
	t.Parallel()
	s := New(Options{Dir: t.TempDir()})
	s.PlayingCard("cam", 2, true)
	if !s.CardAsked("cam", 2) || s.CardAsked("cam", 1) {
		t.Fatal("the order is the channel's own")
	}
	s.PlayingCard("cam", 2, false)
	if s.CardAsked("cam", 2) {
		t.Fatal("a stop clears the order")
	}
	s.PlayingCard("cam", 2, true)
	s.mu.Lock()
	_ = s.start(nil, "cam", 2, 0)
	s.mu.Unlock()
	if s.CardAsked("cam", 2) {
		t.Fatal("the stream that answered spends the order")
	}
}
