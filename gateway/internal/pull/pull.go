// The card pulls that are in the air: which camera, which window, which platform request.
// Memory only — the platform owns the request, this is the gateway's note of who it told.
package pull

import (
	"sync"
	"time"
)

// keep is how long a pull is remembered after it was ordered. A camera told to wait for
// the yard can take a day; after that the platform's own timeout has already failed it.
const keep = 36 * time.Hour

// Pull is one 0x9206 the gateway sent on the platform's behalf.
type Pull struct {
	// ID is the platform's request id, which is also the directory the camera uploads into.
	ID      string
	Ident   string
	Channel int
	From    time.Time
	// Serial is the 0x9206's message serial, which is what a later 0x1206 answers. It is
	// known once Acked: the pull is added before the order leaves, the serial after.
	Serial uint16
	Acked  bool
	At     time.Time
}

// Registry is small on purpose: one entry per transfer in flight, and one transfer per
// camera is the rule the platform's queue enforces.
type Registry struct {
	mu  sync.RWMutex
	by  map[string]Pull
	now func() time.Time
}

func New(now func() time.Time) *Registry {
	if now == nil {
		now = time.Now
	}
	return &Registry{by: map[string]Pull{}, now: now}
}

func (r *Registry) Add(p Pull) {
	if p.ID == "" {
		return
	}
	if p.At.IsZero() {
		p.At = r.now()
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.sweep()
	r.by[p.ID] = p
}

func (r *Registry) Get(id string) (Pull, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p, ok := r.by[id]
	return p, ok
}

// BySerial finds the pull a 0x1206 is answering. Serial numbers wrap and are only unique
// per camera, so the ident is half the key, and after a wrap two pulls can share both: the
// latest one is the one the camera is answering. A camera that finishes before its
// acknowledgement was read is answering its pull still waiting for one: one transfer per
// camera is the rule the platform's queue enforces.
func (r *Registry) BySerial(ident string, serial uint16) (Pull, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if p, ok := r.latest(func(p Pull) bool { return p.Ident == ident && p.Acked && p.Serial == serial }); ok {
		return p, true
	}
	return r.latest(func(p Pull) bool { return p.Ident == ident && !p.Acked })
}

func (r *Registry) latest(match func(Pull) bool) (Pull, bool) {
	var latest Pull
	var found bool
	for _, p := range r.by {
		if match(p) && (!found || p.At.After(latest.At)) {
			latest, found = p, true
		}
	}
	return latest, found
}

func (r *Registry) Forget(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.by, id)
}

// sweep must be called with the write lock held. Nothing schedules it: a registry this
// small is cleaned by the next thing that writes to it.
func (r *Registry) sweep() {
	cutoff := r.now().Add(-keep)
	for id, p := range r.by {
		if p.At.Before(cutoff) {
			delete(r.by, id)
		}
	}
}
