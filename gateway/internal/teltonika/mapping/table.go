package mapping

// Table is how one tracker family reports its fix: the IO that carries the GNSS state and the values that mean a fix.
type Table struct {
	gnss  uint16
	fixed func(v uint64) bool
}

func Default() Table {
	return Table{
		gnss: 69,
		// Traccar reads gnss.state 2 as no fix.
		fixed: func(v uint64) bool { return v != 2 },
	}
}
