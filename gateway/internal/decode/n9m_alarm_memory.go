package decode

import (
	"container/list"
	"sync"
	"time"

	"github.com/assettrackhq/n9m"
)

// alarmTimeKey identifies one alarm across its resends: the same UUID on one unit is
// the same alarm start or end.
type alarmTimeKey struct {
	uuid string
	cmd  int
}

type alarmUnitTimes struct {
	at    map[alarmTimeKey]time.Time
	order []alarmTimeKey
}

type alarmUnitEntry struct {
	ident string
	times *alarmUnitTimes
}

const (
	// How many recent alarms one recorder remembers the time they first got. A busy
	// recorder sends about 20 alarms an hour and a resend can follow later; flooding
	// UUIDs evicts only that recorder's own oldest entry.
	alarmUnitMemory = 64
	// How many recorders keep remembered alarm times. A fleet can have more than 256
	// units, so alarmUnits bounds the total at alarmUnits*alarmUnitMemory entries; the
	// least recently used recorder is dropped first when a new one has an alarm to keep.
	alarmUnits = 4096
)

// alarmTimeBook is the bounded per-recorder memory of the first time each alarm got.
// Its zero value is ready; maps and order are made on first use.
type alarmTimeBook struct {
	mu    sync.Mutex
	units map[string]*list.Element
	lru   *list.List
}

func (b *alarmTimeBook) kept(ident string, a *n9m.Alarm) (time.Time, bool) {
	key := alarmTimeKey{uuid: a.UUID, cmd: a.CmdType}
	b.mu.Lock()
	defer b.mu.Unlock()
	elem := b.units[ident]
	if elem == nil {
		return time.Time{}, false
	}
	at, ok := elem.Value.(*alarmUnitEntry).times.at[key]
	if ok {
		b.lru.MoveToBack(elem)
	}
	return at, ok
}

func (b *alarmTimeBook) keep(ident string, a *n9m.Alarm, at time.Time) time.Time {
	key := alarmTimeKey{uuid: a.UUID, cmd: a.CmdType}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.units == nil {
		b.units = map[string]*list.Element{}
		b.lru = list.New()
	}
	elem := b.units[ident]
	var unit *alarmUnitTimes
	if elem != nil {
		unit = elem.Value.(*alarmUnitEntry).times
		if had, ok := unit.at[key]; ok {
			b.lru.MoveToBack(elem)
			return had
		}
		b.lru.MoveToBack(elem)
	} else {
		if len(b.units) >= alarmUnits {
			oldest := b.lru.Front()
			b.lru.Remove(oldest)
			delete(b.units, oldest.Value.(*alarmUnitEntry).ident)
		}
		unit = &alarmUnitTimes{at: map[alarmTimeKey]time.Time{}}
		b.units[ident] = b.lru.PushBack(&alarmUnitEntry{ident: ident, times: unit})
	}
	if len(unit.order) >= alarmUnitMemory {
		oldest := unit.order[0]
		delete(unit.at, oldest)
		copy(unit.order, unit.order[1:])
		unit.order = unit.order[:len(unit.order)-1]
	}
	unit.at[key] = at
	unit.order = append(unit.order, key)
	return at
}
