// Streamax N9M's common fields: the one standard name each is written under and the raw
// fields it is read from. This is the whole common source map: standard `din.<No>` inputs
// keep their own names per input number, while storage free/total figures, the generic
// telemetry FAULT.TYPE and the alarm extras are raw telemetry, not canonical fields.
package decode

import (
	"slices"
	"strconv"
)

const (
	// N9MEngineIgnition is the ignition, from telemetry's POWERINFO.ACCSTATUS or IO status ACC.A.
	N9MEngineIgnition = "engine.ignition.status"
	// N9MGnssFailureAlarm is raised by alarm types 55 and 105. Missing coordinates never raise it.
	N9MGnssFailureAlarm = "gnss.failure.alarm"
	// N9MVideoLossAlarm is alarm type 0.
	N9MVideoLossAlarm = "video.loss.alarm"
	// N9MVideoBlindAlarm is alarm type 1.
	N9MVideoBlindAlarm = "video.blind.alarm"
	// N9MLowVoltageAlarm is alarm type 9.
	N9MLowVoltageAlarm = "low.voltage.alarm"
	// N9MEmergencyAlarm is alarm type 7.
	N9MEmergencyAlarm = "emergency.alarm"
	// N9MShutdownAlarm is alarm type 38.
	N9MShutdownAlarm = "shutdown.alarm"
	// N9MStorageMediaMalfunction is alarm type 3.
	N9MStorageMediaMalfunction = "storage.media.malfunction"
)

// N9MInputName is the standard name of the recorder's numbered digital input, `din.<No>`.
func N9MInputName(no int) string { return "din." + strconv.Itoa(no) }

// N9MSource is one canonical field's raw source: the protocol's own names for the blocks
// and fields it is read from, and the wire ALARMTYPEs that raise it when it is an alarm.
// The alarm codes are the decoder's existing table; only 105 is confirmed by a capture.
type N9MSource struct {
	Name  string
	Raws  []string
	Codes []int
}

// n9mCanonical is the common source map. It holds the exact eight fields once, in a fixed
// order; the names the decoder writes and the alarm table that raises them all read from here.
var n9mCanonical = []N9MSource{
	{Name: N9MEngineIgnition, Raws: []string{"POWERINFO.ACCSTATUS", "PARAMETER.ACC.A"}},
	{Name: N9MGnssFailureAlarm, Raws: []string{"ALARMTYPE"}, Codes: []int{55, 105}},
	{Name: N9MVideoLossAlarm, Raws: []string{"ALARMTYPE"}, Codes: []int{0}},
	{Name: N9MVideoBlindAlarm, Raws: []string{"ALARMTYPE"}, Codes: []int{1}},
	{Name: N9MLowVoltageAlarm, Raws: []string{"ALARMTYPE"}, Codes: []int{9}},
	{Name: N9MEmergencyAlarm, Raws: []string{"ALARMTYPE"}, Codes: []int{7}},
	{Name: N9MShutdownAlarm, Raws: []string{"ALARMTYPE"}, Codes: []int{38}},
	{Name: N9MStorageMediaMalfunction, Raws: []string{"ALARMTYPE"}, Codes: []int{3}},
}

// N9MCanonical answers the common source map, the eight fields in their fixed order. The
// answer is a copy so a caller cannot change the map the decoder and alarm table read.
func N9MCanonical() []N9MSource {
	out := make([]N9MSource, len(n9mCanonical))
	for i, src := range n9mCanonical {
		out[i] = N9MSource{
			Name:  src.Name,
			Raws:  slices.Clone(src.Raws),
			Codes: slices.Clone(src.Codes),
		}
	}
	return out
}
