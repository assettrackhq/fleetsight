package teltonika

import (
	tlt "github.com/assettrackhq/teltonika"
	tserver "github.com/assettrackhq/teltonika/server"
)

func (l *Listener) avl(s *tserver.Session, p *tlt.AVL) error {
	l.door.Active(s, s.IMEI())
	kind := "live"
	if len(p.Records) > 1 {
		kind = "batch"
	}
	for i := range p.Records {
		// Map copies what it keeps, so the AVL may be reused after return.
		pos, events := l.opts.Tables(s.IMEI()).Map(s.IMEI(), &p.Records[i], kind, l.opts.Now())
		l.opts.Sink.Position(pos)
		for _, e := range events {
			l.opts.Sink.Event(e)
		}
		l.door.Count(s, s.IMEI(), 1, len(events))
	}
	return nil
}
