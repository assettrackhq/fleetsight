// The JT/T 808 alarm word: its bit names for the audit trail, and the two bits the product has a type for.
// One pass over 32 bits, and a quiet report — which is nearly all of them — allocates nothing.
package decode

import (
	"math/bits"
	"strconv"

	"github.com/assettrackhq/jt808"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// alarmNames keeps the raw alarm word readable in the platform's audit trail.
func alarmNames(word uint32) []string {
	if word == 0 {
		return nil
	}
	out := make([]string, 0, bits.OnesCount32(word))
	for i := range 32 {
		if word&(1<<i) != 0 {
			out = append(out, jt808.AlarmName(i))
		}
	}
	return out
}

// edgeEvents raises the two alarm bits the contract has a type for, on the rising edge.
// A bit stays set while the condition lasts, so a held SOS button is one event, not one
// event every few seconds for as long as a finger is on it.
func (d *Decoder) edgeEvents(word, prev uint32, f Frame, out []contract.Event) []contract.Event {
	rising := word &^ prev
	for _, a := range alarmBitTypes {
		if rising&(1<<a.bit) != 0 {
			out = append(out, f.event(edgeKey(f, a.kind), a.kind, sourceAlarmBit, baseSeverity[a.kind]))
		}
	}
	return out
}

// alarmBitTypes are raised in this order when both bits rise in one report.
var alarmBitTypes = [...]struct {
	bit  int
	kind string
}{{jt808.AlarmEmergency, "sos"}, {jt808.AlarmCollision, "collision"}}

const sourceAlarmBit = "jt808/alarm-bit"

// edgeKey ties the event to the second it was reported for: the same alarm redelivered
// carries the same key, a new one a second later does not.
func edgeKey(f Frame, kind string) string {
	b := make([]byte, 0, len(f.Ident)+len(kind)+14)
	b = append(b, f.Ident...)
	b = append(b, ':')
	b = append(b, kind...)
	b = append(b, ':')
	b = strconv.AppendInt(b, f.OccurredAt.Unix(), 10)
	return string(b)
}
