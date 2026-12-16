package teltonika

import (
	"log/slog"
	"net"

	tserver "github.com/assettrackhq/teltonika/server"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

func (l *Listener) accept(imei string, addr net.Addr) bool {
	if !l.opts.Allow.Allows(imei) {
		slog.Warn("tracker not on the allowlist",
			slog.String("ident", imei), slog.String("addr", addr.String()))
		l.opts.Allow.Refused(imei, addr.String(), l.opts.Now())
		return false
	}
	return true
}

func (l *Listener) open(s *tserver.Session) {
	imei, addr := s.IMEI(), s.RemoteAddr().String()
	l.gate.Hold()
	l.gate.Admit(addr)
	l.conns.Name(addr, imei)
	l.door.Opened(s, imei, addr, "", contract.Health{})
}

func (l *Listener) closed(s *tserver.Session, err error) {
	defer l.gate.Release()
	imei := s.IMEI()
	// The library drops a session from its registry before calling this, so a session still
	// registered under the IMEI is a newer one: the tracker reconnected before the old
	// socket was noticed, and its Online=true has already gone out.
	if cur, ok := l.srv.Session(imei); ok && cur != s {
		l.door.Replaced(imei)
		return
	}
	l.door.Closed(s, imei, err)
}
