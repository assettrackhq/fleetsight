package teltonika

import (
	"log/slog"
	"net"

	tserver "github.com/assettrackhq/teltonika/server"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/hangup"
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
	now := l.opts.Now()
	online := true
	l.opts.Sink.Health(contract.Health{Ident: imei, At: now, Online: &online, LastActiveAt: &now})
	l.note(contract.LogEntry{Ident: imei, Event: "session.opened", Detail: addr, Protocol: "teltonika"})
	slog.Info("tracker online", slog.String("ident", imei), slog.String("addr", addr))
}

func (l *Listener) closed(s *tserver.Session, err error) {
	defer l.gate.Release()
	imei := s.IMEI()
	// The library drops a session from its registry before calling this, so a session still
	// registered under the IMEI is a newer one: the tracker reconnected before the old
	// socket was noticed, and its Online=true has already gone out.
	if cur, ok := l.srv.Session(imei); ok && cur != s {
		l.note(contract.LogEntry{Ident: imei, Event: "session.closed", Reason: "replaced"})
		return
	}
	// Close waits for this handler before the sink is stopped, so the entry still goes out.
	if l.gate.Closing() {
		l.note(contract.LogEntry{Ident: imei, Event: "session.closed", Reason: "gateway_restart"})
		return
	}
	reason, detail := hangup.Reason(err)
	l.note(contract.LogEntry{Ident: imei, Event: "session.closed", Reason: reason, Detail: detail})
	offline := false
	l.opts.Sink.Health(contract.Health{Ident: imei, At: l.opts.Now(), Online: &offline})
	slog.Info("tracker offline", slog.String("ident", imei), slog.Any("err", err))
}

func (l *Listener) note(e contract.LogEntry) {
	e.At = l.opts.Now()
	l.opts.Sink.Log(e)
}
