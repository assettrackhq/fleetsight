package howenlink

import (
	"context"
	"errors"
	"time"

	"github.com/assettrackhq/howen"
)

// ErrNotConnected means no Howen recorder with that ident holds a link.
var ErrNotConnected = errors.New("howen: not connected")

// Reach asks a connected recorder to subscribe to status again, which it answers
// with a StatusSubscribeAck even when it was already subscribed. The round trip is
// the application-level proof that its software is listening now.
func (s *Server) Reach(ctx context.Context, ident string) (int, error) {
	ln := s.linkOf(ident)
	if ln == nil {
		return 0, ErrNotConnected
	}
	ln.reachMu.Lock()
	defer ln.reachMu.Unlock()
	ch := make(chan struct{}, 1)
	ln.reachAckMu.Lock()
	ln.reachAck = ch
	ln.reachAckMu.Unlock()
	defer func() {
		ln.reachAckMu.Lock()
		if ln.reachAck == ch {
			ln.reachAck = nil
		}
		ln.reachAckMu.Unlock()
	}()

	out, err := howen.AppendJSON(nil, howen.StatusSubscribe,
		howen.StatusSubscription{Session: ln.session, Content: howen.ContentSupported})
	if err != nil {
		return 0, err
	}
	start := time.Now()
	if err := ln.write(out); err != nil {
		return 0, err
	}
	select {
	case <-ch:
		return int(time.Since(start).Milliseconds()), nil
	case <-ln.done:
		return 0, ErrNotConnected
	case <-ctx.Done():
		return 0, ctx.Err()
	}
}
