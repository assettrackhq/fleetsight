package teltonika

import (
	"fmt"
	"sort"
	"strings"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/teltonika/mapping"
)

// Profiles says which IO table each tracker reads, assigned by IMEI the way 808 profiles are.
type Profiles struct {
	lists []assigned
	def   mapping.Table
}

type assigned struct {
	name string
	prof mapping.Table
	list *admit.Allowlist
}

func IsProfile(name string) bool {
	_, ok := mapping.Profile(name)
	return ok
}

func NewProfiles(idents map[string][]string, files map[string]string, ioFile string) (*Profiles, error) {
	load := func(name string) (mapping.Table, error) {
		table, ok := mapping.Profile(name)
		if !ok {
			return mapping.Table{}, fmt.Errorf("unknown teltonika profile %q: this build has %s", name, strings.Join(mapping.ProfileNames(), ", "))
		}
		if ioFile != "" {
			var err error
			table, err = mapping.LoadIOFile(ioFile, table)
			if err != nil {
				return mapping.Table{}, err
			}
		}
		return table, nil
	}
	var p Profiles
	def, err := load("fmb")
	if err != nil {
		return nil, err
	}
	p.def = def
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
		prof, err := load(name)
		if err != nil {
			return nil, err
		}
		list := &admit.Allowlist{Path: files[name], Fixed: idents[name]}
		if list.Open() {
			// Named with neither a file nor a number: it would claim every tracker.
			continue
		}
		p.lists = append(p.lists, assigned{name: name, prof: prof, list: list})
	}
	return &p, nil
}

func (p *Profiles) For(imei string) mapping.Table {
	for _, a := range p.lists {
		if a.list.Allows(imei) {
			return a.prof
		}
	}
	return p.def
}

func (p *Profiles) Describe() string {
	names := make([]string, len(p.lists))
	for i, a := range p.lists {
		names[i] = a.name
	}
	return strings.Join(names, ", ")
}
