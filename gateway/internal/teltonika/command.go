package teltonika

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/device"
)

func (l *Listener) Do(ctx context.Context, ident string, c device.Command) (device.Answer, error) {
	s, ok := l.srv.Session(ident)
	// Quietly: the router asks every listener, and only one of them holds the ident.
	if !ok {
		return device.Answer{}, device.ErrNotConnected
	}
	text, err := codec12(c)
	if err != nil {
		return device.Answer{}, err
	}
	verb := text
	if fields := strings.Fields(text); len(fields) > 0 {
		verb = fields[0]
	}
	l.door.Note(contract.LogEntry{Ident: ident, Event: "command.sent", Command: verb})
	start := time.Now()
	reply, err := s.Command(ctx, text)
	rtt := int(time.Since(start).Milliseconds())
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		l.door.Note(contract.LogEntry{Ident: ident, Event: "command.failed", Reason: "no_answer", Command: verb})
	case err != nil:
		l.door.Note(contract.LogEntry{Ident: ident, Event: "command.failed", Reason: "not_connected", Command: verb, Detail: err.Error()})
	default:
		l.door.Note(contract.LogEntry{Ident: ident, Event: "command.answered", Command: verb, RttMs: &rtt})
	}
	if err != nil {
		return device.Answer{}, err
	}
	return device.Answer{Text: reply, RttMs: rtt}, nil
}
