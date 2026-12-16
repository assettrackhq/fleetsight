package media

import (
	"strconv"
	"strings"
)

// standardNameFields is how many underscore-separated fields the T/JSATL12 file name has:
// terminal, channel, alarm type, serial, alarm number.
const standardNameFields = 5

// maxChannel is past any camera on the market and short of a number that came out of a date.
const maxChannel = 63

// Classify reads the T/JSATL12 file name: <terminal>_<channel>_<alarmType>_<serial>_<alarmNo>.<ext>.
// The channel is only believed when the first field is this device's own id — that is what
// makes the name the standard's rather than a vendor's. Anything else is stored with no
// channel at all, because a clip filed under the wrong camera is worse than an unfiled one.
func Classify(name, ident string) (string, *int) {
	kind := "snapshot"
	switch ContentType(name) {
	case "video/mp4", "video/h264":
		kind = "event_clip"
	}
	parts := strings.Split(name, "_")
	if len(parts) < standardNameFields || ident == "" ||
		strings.TrimLeft(parts[0], "0") != strings.TrimLeft(ident, "0") {
		return kind, nil
	}
	n, err := strconv.Atoi(parts[1])
	if err != nil || n < 0 || n > maxChannel {
		return kind, nil
	}
	return kind, &n
}
