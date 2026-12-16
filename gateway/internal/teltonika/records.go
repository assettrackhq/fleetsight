package teltonika

import (
	tlt "github.com/assettrackhq/teltonika"
	tserver "github.com/assettrackhq/teltonika/server"

	"github.com/assettrackhq/fleetsight/gateway/internal/teltonika/mapping"
)

func (l *Listener) avl(s *tserver.Session, p *tlt.AVL) error {
	kind := "live"
	if len(p.Records) > 1 {
		kind = "batch"
	}
	for i := range p.Records {
		// Map copies what it keeps, so the AVL may be reused after return.
		pos, events := mapping.Map(s.IMEI(), &p.Records[i], kind, l.opts.Now())
		l.opts.Sink.Position(pos)
		for _, e := range events {
			l.opts.Sink.Event(e)
		}
	}
	return nil
}
