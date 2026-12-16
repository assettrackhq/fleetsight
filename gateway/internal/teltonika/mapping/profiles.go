package mapping

import "sort"

// On FMC640/650 ids 81-89 mean other things and GNSS status is IO 71 (0 off, 1 no antenna,
// 2 no fix, 3 fix, 4 sleep, 5 overcurrent), so those ids go out as teltonika.<id> until an IO file names them.
func fmc6xx() Table {
	rows := make(map[uint16]ioRow, len(ioTable))
	for id, row := range ioTable {
		rows[id] = row
	}
	for id := 81; id <= 89; id++ {
		delete(rows, uint16(id))
	}
	delete(rows, 69)
	rows[71] = ioRow{"gnss.state.enum", asSent}
	return Table{
		rows:  rows,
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
