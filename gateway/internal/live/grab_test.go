package live

import (
	"strings"
	"testing"
)

func TestGrabTakesOneKeyFrameAndLetsGo(t *testing.T) {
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
	s := New(Options{Addr: "127.0.0.1:0"})
	_, cancel := s.Grab("1", 1)
	cancel()
	if len(s.grabs) != 0 {
		t.Fatalf("cancel left %v", s.grabs)
	}
}

func TestCardKeepsWholePlaylist(t *testing.T) {
	s := New(Options{Dir: t.TempDir()})
	args := func() string {
		s.mu.Lock()
		defer s.mu.Unlock()
		w, err := s.start(nil, "cam", 1, 0)
		if err != nil {
			t.Fatal(err)
		}
		return strings.Join(w.out, " ")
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
	_, _ = s.start(nil, "cam", 2, 0)
	s.mu.Unlock()
	if s.CardAsked("cam", 2) {
		t.Fatal("the stream that answered spends the order")
	}
}
