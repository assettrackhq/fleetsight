// Which vendor profile each camera runs — one allowlist per profile, named the way cameras are let in.
// Nothing on the wire says a camera's vendor, so the answer can only come from configuration.
package ingest

import (
	"fmt"
	"sort"
	"strings"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
)

// Profiles answers which profile a device number runs. Each profile gets an allowlist of
// its own, so a camera is assigned to a vendor exactly the way it is let in at all: a few
// numbers in the environment, or a file that can be added to without a restart.
type Profiles struct {
	// lists are in name order, and the first that claims a device number wins. A camera
	// named under two profiles is a mistake in configuration; this makes its outcome the
	// same on every start instead of whichever name the map happened to yield first.
	lists []assigned
	// def is for a camera no list names, which is the whole of a single-vendor fleet.
	// Nil, the usual state, reads it as plain JT/T 808, JT/T 1078 and T/JSATL12.
	def decode.Profile
}

type assigned struct {
	prof decode.Profile
	list *admit.Allowlist
}

// NewProfiles builds the selector. A name no build knows is an error here, at start, rather
// than a fleet read as plain 808 for however long it takes someone to notice.
func NewProfiles(idents map[string][]string, files map[string]string, def string) (*Profiles, error) {
	p := &Profiles{}
	if def != "" {
		prof, ok := decode.Profiles[def]
		if !ok {
			return nil, unknownProfile(def)
		}
		p.def = prof
	}
	names := make([]string, 0, len(idents)+len(files))
	for name := range idents {
		names = append(names, name)
	}
	for name := range files {
		if _, both := idents[name]; !both {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	for _, name := range names {
		prof, ok := decode.Profiles[name]
		if !ok {
			return nil, unknownProfile(name)
		}
		list := &admit.Allowlist{Path: files[name], Fixed: idents[name]}
		if list.Open() {
			// Named with neither a file nor a number: it would claim every camera.
			continue
		}
		p.lists = append(p.lists, assigned{prof: prof, list: list})
	}
	return p, nil
}

func unknownProfile(name string) error {
	return fmt.Errorf("unknown profile %q: this build has %s", name, strings.Join(decode.ProfileNames(), ", "))
}

// For is what the decoder calls on every report, so it does no work beyond the lookups the
// allowlists already cache.
func (p *Profiles) For(ident string) decode.Profile {
	for _, a := range p.lists {
		if a.list.Allows(ident) {
			return a.prof
		}
	}
	return p.def
}

// Describe is the line the gateway logs at start: which profiles are assigned to anybody,
// and what an unnamed camera is read as.
func (p *Profiles) Describe() string {
	out := make([]string, 0, len(p.lists)+1)
	for _, a := range p.lists {
		out = append(out, a.prof.Name())
	}
	if p.def != nil {
		out = append(out, "default="+p.def.Name())
	}
	if len(out) == 0 {
		return "none"
	}
	return strings.Join(out, ", ")
}
