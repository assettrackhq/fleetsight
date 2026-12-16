package decode

import (
	"time"

	"github.com/assettrackhq/jt808"
)

// bsjTimezone is the 0xEB item a BSJ camera states its zone in (Device Timezone Status Upload,
// in BSJ's "JT808 Additional Information Item Protocol"): the hour east of UTC as a signed
// byte, -11 to 12, then the minutes, 0, 15, 30 or 45, then a flag. Flag 1 means the system
// clock is fixed at UTC and the zone only moves the watermark on the video.
const bsjTimezone = 0x0131

// declaredZone is the offset from UTC of the clock the report is written in, as the camera
// states it, and false when the report states none or states it in bytes that do not fit.
func declaredZone(l *jt808.Location) (time.Duration, bool) {
	for _, a := range l.Additions {
		if a.ID != 0xEB {
			continue
		}
		for data := a.Data; len(data) >= 4; {
			n := int(be16(data))
			if n < 2 || len(data) < 2+n {
				break
			}
			if be16(data[2:]) == bsjTimezone {
				return zoneOf(data[4 : 2+n])
			}
			data = data[2+n:]
		}
	}
	return 0, false
}

func zoneOf(v []byte) (time.Duration, bool) {
	if len(v) < 2 {
		return 0, false
	}
	hours, minutes := int(int8(v[0])), int(v[1])
	if hours < -11 || hours > 12 || minutes%15 != 0 || minutes > 45 {
		return 0, false
	}
	if len(v) >= 3 && v[2] == 1 {
		return 0, true // the zone is the watermark's; the clock itself runs on UTC
	}
	offset := time.Duration(hours)*time.Hour + time.Duration(minutes)*time.Minute
	if hours < 0 {
		offset = time.Duration(hours)*time.Hour - time.Duration(minutes)*time.Minute
	}
	return offset, true
}
