package decode

import (
	"strings"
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

// SystemInfoZone is the offset from UTC the 0x6006 system information text states in its
// GMT field, and false when the body holds no field that parses. The camera sends the text
// as 0x00 followed by *getinfo:system#Key:Value#...#...*.
func SystemInfoZone(body []byte) (time.Duration, bool) {
	v, ok := systemInfoField(body, "GMT")
	if !ok {
		return 0, false
	}
	neg := false
	switch {
	case strings.HasPrefix(v, "+"):
		v = v[1:]
	case strings.HasPrefix(v, "-"):
		neg = true
		v = v[1:]
	default:
		return 0, false
	}
	colon := strings.IndexByte(v, ':')
	if colon < 1 || colon > 2 {
		return 0, false
	}
	hours, ok := smallInt(v[:colon])
	if !ok {
		return 0, false
	}
	minutes, ok := smallInt(v[colon+1:])
	if !ok || minutes >= 60 {
		return 0, false
	}
	offset := time.Duration(hours)*time.Hour + time.Duration(minutes)*time.Minute
	if neg {
		return -offset, true
	}
	return offset, true
}

// SystemInfoClock is the RTC field parsed as a UTC wall clock, so it can be compared with
// the time the caller expects without the camera's zone applied to it twice.
func SystemInfoClock(body []byte) (time.Time, bool) {
	v, ok := systemInfoField(body, "RTC")
	if !ok {
		return time.Time{}, false
	}
	t, err := time.ParseInLocation("2006-01-02 15:04:05", v, time.UTC)
	if err != nil {
		return time.Time{}, false
	}
	return t, true
}

// systemInfoField finds key only at a field boundary, after # or *, and returns its value
// up to the next # or *.
func systemInfoField(body []byte, key string) (string, bool) {
	prefix := key + ":"
	s := string(body)
	for i := 0; i+len(prefix) < len(s); i++ {
		if s[i] != '#' && s[i] != '*' {
			continue
		}
		if !strings.HasPrefix(s[i+1:], prefix) {
			continue
		}
		v := s[i+1+len(prefix):]
		if j := strings.IndexAny(v, "#*"); j >= 0 {
			v = v[:j]
		}
		return v, true
	}
	return "", false
}

func smallInt(s string) (int, bool) {
	if len(s) < 1 || len(s) > 2 {
		return 0, false
	}
	n := 0
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return 0, false
		}
		n = n*10 + int(s[i]-'0')
	}
	return n, true
}
