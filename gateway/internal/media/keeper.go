package media

import (
	"errors"
	"io"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
)

// Publisher is the sink, narrowed to the one thing a file needs from it.
type Publisher interface {
	Media(contract.Media)
}

var ErrNoStore = errors.New("no media store configured")

// Keeper is where every inlet's file ends: the store, the camera's traffic and the clip row
// on the platform, in that order, so a row never names bytes the store does not have.
type Keeper struct {
	Store Store
	Sink  Publisher
	// Meter counts each file against its camera. Nil for an inlet whose connection is
	// counted already, so the same bytes are not counted twice.
	Meter *meter.Meter
}

// Put streams r into the store under key and counts what was read against ident: those
// bytes crossed the SIM whether or not the store kept them.
func (k Keeper) Put(ident, key string, r io.Reader) (int64, error) {
	if k.Store == nil {
		return 0, ErrNoStore
	}
	n, err := k.Store.PutStream(key, r)
	k.Meter.Add(ident, n)
	return n, err
}

// Keep stores r at m.StorageKey and publishes m with the size the store wrote. A row with
// no status is ready and one with no content type takes it from the file name.
func (k Keeper) Keep(m contract.Media, r io.Reader) (contract.Media, error) {
	n, err := k.Put(m.Ident, m.StorageKey, r)
	if err != nil {
		return m, err
	}
	m.SizeBytes = n
	if m.Status == "" {
		m.Status = "ready"
	}
	if m.ContentType == "" {
		m.ContentType = ContentType(m.FileName)
	}
	k.Publish(m)
	return m, nil
}

// Publish announces a row without storing anything, for a file whose bytes are on their way.
func (k Keeper) Publish(m contract.Media) {
	if k.Sink != nil {
		k.Sink.Media(m)
	}
}
