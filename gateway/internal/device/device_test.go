package device

import (
	"context"
	"errors"
	"testing"
)

type fakeCommander struct {
	ident string
	ans   Answer
	err   error
}

func (f fakeCommander) Do(ctx context.Context, ident string, c Command) (Answer, error) {
	if ident != f.ident {
		return Answer{}, ErrNotConnected
	}
	return f.ans, f.err
}

func TestRouterAsksUntilAListenerHoldsTheIdent(t *testing.T) {
	first := fakeCommander{ident: "first", ans: Answer{Text: "wrong"}}
	second := fakeCommander{ident: "second", ans: Answer{Text: "INI:ok", RttMs: 12}}
	r := Router{first, second}

	got, err := r.Do(context.Background(), "second", Command{Name: "reboot"})
	if err != nil {
		t.Fatalf("route: %v", err)
	}
	if got.Text != "INI:ok" || got.RttMs != 12 {
		t.Fatalf("answer = %+v, want the second listener's", got)
	}
}

func TestRouterReturnsNotConnectedWhenNoListenerHoldsTheIdent(t *testing.T) {
	r := Router{fakeCommander{ident: "first"}, fakeCommander{ident: "second"}}
	_, err := r.Do(context.Background(), "absent", Command{Name: "reboot"})
	if !errors.Is(err, ErrNotConnected) {
		t.Fatalf("route absent = %v, want ErrNotConnected", err)
	}
}

func TestCommandDecodeEmptyAndBadJSON(t *testing.T) {
	var out Output
	if err := (Command{}).Decode(&out); err != nil {
		t.Fatalf("empty properties: %v", err)
	}
	if out != (Output{}) {
		t.Fatalf("empty properties left %+v", out)
	}
	if err := (Command{Properties: []byte("{bad")}).Decode(&out); err == nil {
		t.Fatal("bad properties decoded without an error")
	}
}
