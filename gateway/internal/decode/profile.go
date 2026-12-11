// The seam a vendor's code dialect plugs into, and the table of the ones built in.
// A device runs at most one, named per device number: no byte on the wire says which.
package decode

import (
	"sort"

	"github.com/assettrackhq/jt808"
)

// Profile is a vendor's reading of the additions the standard leaves open. A rule file
// (LoadDialect) already covers a vendor whose addition is a flat record; a Profile is for
// everything a rule cannot say: sub-types nested inside one addition, scaled numbers,
// telemetry that belongs on the position rather than on an event, and ids a vendor reuses
// from JT/T 1078 for something else entirely.
type Profile interface {
	Name() string
	// Claims is true for an addition this profile reads itself, which skips the
	// standard's own reading of that id — the point of it being an id JT/T 1078 has
	// already spent, where nothing but the device number tells the two readings apart.
	Claims(id uint8) bool
	// Read runs after the standard's additions and after the alarm word, so what the
	// profile learns can reach events it did not raise itself.
	Read(d *Decoder, l *jt808.Location, res *Result, f Frame)
}

// Profiles is every built-in profile under the name a deployment writes in its
// configuration. A vendor is added in three places and no others: a package under jt808
// that reads its bytes, a file beside this one that turns them into the contract, and a
// line here.
var Profiles = map[string]Profile{
	"streamax-bus": busProfile{},
	"jimi":         jimiProfile{},
}

// ProfileNames is the table in a fixed order, for an error that has to say what was on
// offer and for the line the gateway logs at start.
func ProfileNames() []string {
	out := make([]string, 0, len(Profiles))
	for name := range Profiles {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}
