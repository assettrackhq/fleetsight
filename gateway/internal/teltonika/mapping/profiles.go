package mapping

import "sort"

// On FMC640/650 GNSS status is IO 71 (0 off, 1 no antenna, 2 no fix, 3 fix, 4 sleep, 5 overcurrent).
func fmc6xx() Table {
	return Table{
		gnss:  71,
		fixed: func(v uint64) bool { return v == 3 },
	}
}

var profiles = map[string]func() Table{
	"fmb":    Default,
	"fmc6xx": fmc6xx,
}

func Profile(name string) (Table, bool) {
	f, ok := profiles[name]
	if !ok {
		return Table{}, false
	}
	return f(), true
}

func ProfileNames() []string {
	names := make([]string, 0, len(profiles))
	for name := range profiles {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}
