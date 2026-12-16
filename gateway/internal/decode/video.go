// The JT/T 1078 video additions: a covered lens is an event, a broken card is health.
// Health fields stay unset unless the camera actually said something about them.
package decode

import (
	"encoding/binary"
	"strconv"

	"github.com/assettrackhq/jt808"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// bitStorageFault is the storage bit of the 0x14 fault word.
const bitStorageFault = 2

const (
	sourceObstruction = "jt1078/0x16"
	obstructedType    = "camera_obstructed"
)

// videoFault reads one video addition into health, and returns obstruction events.
func videoFault(id uint8, data []byte, h *contract.Health, f Frame, out []contract.Event) []contract.Event {
	switch id {
	case jt808.AddVideoFaults:
		if len(data) >= 4 {
			cardSays(h, binary.BigEndian.Uint32(data)&(1<<bitStorageFault) != 0)
		}
	case jt808.AddSignalLost:
		if len(data) >= 4 {
			// Never nil once the camera spoke: an empty list is how a channel's recovery
			// reaches the platform.
			h.LostChannels = jt808.Channels(binary.BigEndian.Uint32(data), []int{})
		}
	case jt808.AddObstructed:
		if len(data) < 4 {
			break
		}
		covered := jt808.Channels(binary.BigEndian.Uint32(data), nil)
		h.Obstructed = ptr(len(covered) > 0)
		for _, c := range covered {
			e := f.event(obstructionKey(f, c), obstructedType, sourceObstruction,
				baseSeverity[obstructedType])
			e.Channel = ptr(c)
			out = append(out, e)
		}
	case jt808.AddStorageBad:
		if len(data) >= 2 {
			cardSays(h, binary.BigEndian.Uint16(data) != 0)
		}
	}
	return out
}

// cardSays records one addition's word on the card. A clean word is "ok", so a replaced card
// clears the fault, but it never overrules another addition in the same report that saw one.
func cardSays(h *contract.Health, fault bool) {
	switch {
	case fault:
		h.Sd = ptr("error")
	case h.Sd == nil:
		h.Sd = ptr("ok")
	}
}

// obstructionKey holds one event per channel per minute: a covered lens stays covered,
// and the review queue must not fill with the same complaint.
func obstructionKey(f Frame, channel int) string {
	b := make([]byte, 0, len(f.Ident)+24)
	b = append(b, f.Ident...)
	b = append(b, ":obstructed:"...)
	b = strconv.AppendInt(b, int64(channel), 10)
	b = append(b, ':')
	b = strconv.AppendInt(b, f.OccurredAt.Unix()/secondsPerMinute, 10)
	return string(b)
}
