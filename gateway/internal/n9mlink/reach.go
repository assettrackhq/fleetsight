package n9mlink

import (
	"context"
	"errors"
	"time"

	"github.com/assettrackhq/n9m"
)

// Reach asks a connected recorder for its configuration and reports how long the
// answer took. The recorder has no heartbeat query like JT/T 808, so a CONFIGMODEL GET
// is the harmless application-level proof that its software is listening now.
func (s *Server) Reach(ctx context.Context, ident string) (int, error) {
	s.liveMu.Lock()
	ln := s.links[ident]
	s.liveMu.Unlock()
	if ln == nil {
		return 0, ErrNotConnected
	}
	ln.reachMu.Lock()
	defer ln.reachMu.Unlock()
	ch := make(chan struct{}, 1)
	ln.configWaitMu.Lock()
	ln.configWait = ch
	ln.configWaitMu.Unlock()
	defer func() {
		ln.configWaitMu.Lock()
		if ln.configWait == ch {
			ln.configWait = nil
		}
		ln.configWaitMu.Unlock()
	}()

	start := time.Now()
	if err := ln.writeJSON(n9m.GetChannelConfig(ln.session)); err != nil {
		return 0, err
	}
	select {
	case <-ch:
		return int(time.Since(start).Milliseconds()), nil
	case <-ln.done:
		return 0, ErrNotConnected
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return 0, ctx.Err()
		}
		return 0, ctx.Err()
	}
}
