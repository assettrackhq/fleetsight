// The wire shape the gateway posts to the platform: the Go half of `ingestBatch` in
// packages/contract, held to it by the shared fixture packages/contract/fixtures/ingest-batch.json.
// What the device cannot know (vehicleId, address, review status) is left out, never guessed here.
package contract

import "time"

// Batch is one POST to the platform. Everything in it is idempotent by Key:
// a redelivered batch must change nothing on the platform side.
type Batch struct {
	Gateway   string     `json:"gateway"`
	SentAt    time.Time  `json:"sentAt"`
	Positions []Position `json:"positions,omitempty"`
	Events    []Event    `json:"events,omitempty"`
	Media     []Media    `json:"media,omitempty"`
	Health    []Health   `json:"health,omitempty"`
	Usage     []Usage    `json:"usage,omitempty"`
	Uploads   []Upload   `json:"uploads,omitempty"`
	Log       []LogEntry `json:"log,omitempty"`
}

// Position is one telemetry row. `Ident` is the terminal id the device authenticates with —
// the same key VideoEvent.ident carries, so a clip attaches to the track without a join.
type Position struct {
	Ident      string    `json:"ident"`
	OccurredAt time.Time `json:"timestamp"`
	ReceivedAt time.Time `json:"receivedAt"`
	// The coordinates are what the device reported, also when it marks the fix as not
	// positioned: Params carries `position.valid`, and the platform decides what that means.
	Lat        float64 `json:"position.latitude"`
	Lon        float64 `json:"position.longitude"`
	SpeedKmh   float64 `json:"position.speed"`
	HeadingDeg int     `json:"position.direction"`
	AltitudeM  int     `json:"position.altitude"`
	Satellites *int    `json:"position.satellites,omitempty"`
	// Alarms are the raw JT/T 808 alarm bits that are set, by name. The platform keeps them
	// for audit; the ones that mean something to a user are already in Events.
	Alarms []string `json:"alarms,omitempty"`
	// Kind says how the report arrived: "live" (0x0200), or from a 0x0704 catch-up, "stored"
	// for blind-spot reports and "batch" for the rest.
	Kind string `json:"kind,omitempty"`
	// Params is everything else the report carried, under the names docs/devices.md lists;
	// an id nobody has mapped is hex under its protocol id (jt808.0xNN).
	Params map[string]any `json:"params,omitempty"`
}

// Event maps onto VideoEvent in the contract. The platform fills vehicleId, driverId,
// address and review; the gateway fills only what came off the wire.
type Event struct {
	// Key is the idempotency key: the same alarm redelivered carries the same key.
	Key        string    `json:"key"`
	Ident      string    `json:"ident"`
	Type       string    `json:"type"`
	Severity   int       `json:"severity"`
	OccurredAt time.Time `json:"occurredAt"`
	ReceivedAt time.Time `json:"receivedAt"`
	// Confidence is always null on JT/T 808 and T/JSATL12 — neither carries one.
	// It stays in the shape because the contract has the field and BSJ may fill it.
	Confidence *float64 `json:"confidence"`
	Lat        *float64 `json:"lat"`
	Lon        *float64 `json:"lon"`
	SpeedKmh   *float64 `json:"speedKmh"`
	Channel    *int     `json:"channel,omitempty"`
	// AlarmNo is the T/JSATL12 alarm number. It is what ties attachments to this event,
	// and what goes back to the device in 0x9208 to ask for them.
	AlarmNo string `json:"alarmNo,omitempty"`
	// Source names the wire construct this came from, e.g. "jsatl12/0x65" or "jt808/alarm-bit".
	Source string `json:"source"`
	// Detail carries the per-type extras the standard defines: fatigue level, deviation side,
	// distance to the vehicle in front. Screens may show them; nothing depends on them.
	Detail map[string]any `json:"detail,omitempty"`
}

// Media maps onto MediaRef. The gateway stores the bytes and reports where they went;
// the platform owns the signed URL and the expiry policy.
type Media struct {
	Key     string `json:"key"`
	Ident   string `json:"ident"`
	AlarmNo string `json:"alarmNo,omitempty"`
	Kind    string `json:"kind"`
	// Channel is absent when the file name does not follow the standard: a clip filed
	// under the wrong camera is worse than one the platform asks a human about.
	Channel     *int      `json:"channel,omitempty"`
	StartedAt   time.Time `json:"startedAt"`
	DurationMs  int64     `json:"durationMs"`
	SizeBytes   int64     `json:"sizeBytes"`
	Status      string    `json:"status"`
	StorageKey  string    `json:"storageKey"`
	ContentType string    `json:"contentType"`
	FileName    string    `json:"fileName"`
	// RequestID is the platform's SD request this file answers, learnt from the directory
	// the camera uploaded into. Present only on a window pulled off the card, and the only
	// link there is: the file name is the camera's, and it says nothing about who asked.
	RequestID string `json:"requestId,omitempty"`
	// FilmedAt is when the footage was filmed, by the camera's clock, on a recording a viewer
	// made of a card played back: StartedAt stays the moment it was kept, which is what ties
	// it to the viewer's recording.
	FilmedAt *time.Time `json:"filmedAt,omitempty"`
}

// Upload is a camera saying how a card pull ended (0x1206). It is separate from Media
// because a refusal produces no file, and a failure nobody hears about is a request that
// sits at "transferring" until a timeout guesses.
type Upload struct {
	RequestID string    `json:"requestId"`
	Ident     string    `json:"ident,omitempty"`
	At        time.Time `json:"at"`
	// Result is the 0x1206 value: 0 done, 1 failed, 2 cancelled.
	Result int `json:"result"`
}

// Usage is the running total of bytes counted for one ident on one UTC day, not a delta:
// a batch redelivered after a restart must not count the same bytes twice.
type Usage struct {
	Ident string `json:"ident"`
	Day   string `json:"day"`
	Bytes int64  `json:"bytes"`
}

// Health maps onto CameraHealth. Every field is a pointer: a device that said nothing
// about its SD card must not flip the platform's stored value to a guess.
type Health struct {
	Ident      string    `json:"ident"`
	At         time.Time `json:"at"`
	Online     *bool     `json:"online,omitempty"`
	Sd         *string   `json:"sd,omitempty"`
	Obstructed *bool     `json:"obstructed,omitempty"`
	// LostChannels lists channels reporting video signal loss (JT/T 1078 addition 0x15).
	// Absent when the report had no 0x15, empty when it had one with no channel lost.
	LostChannels []int `json:"lostChannels,omitzero"`
	// VideoChannels is how many video inputs the camera says it has (0x1003, asked on connect).
	VideoChannels *int `json:"videoChannels,omitempty"`
	// LastActiveAt is the camera's last traffic of any kind, heartbeats included. It rides on
	// Online=true and then goes out at most once a minute while the session has traffic.
	LastActiveAt *time.Time `json:"lastActiveAt,omitempty"`
	// ClockOffsetMinutes is the zone the camera's clock runs in, as minutes east of UTC, and
	// ClockSource where it came from: "pinned" by a person or "declared" by the camera. Both are
	// absent until a zone is known.
	ClockOffsetMinutes *int    `json:"clockOffsetMinutes,omitempty"`
	ClockSource        *string `json:"clockSource,omitempty"`
}

// ClockHealth is the health that says a camera's clock, for a change or a connect.
func ClockHealth(ident string, at time.Time, offset time.Duration, source string) Health {
	minutes := int(offset / time.Minute)
	return Health{Ident: ident, At: at, ClockOffsetMinutes: &minutes, ClockSource: &source}
}

// LogEntry is one thing that happened to a camera's connection or to a command sent to it,
// the same events for every protocol. Heartbeats and positions are traffic, not log.
type LogEntry struct {
	Ident string    `json:"ident"`
	At    time.Time `json:"at"`
	// Event is session.opened, session.closed, command.sent, command.answered or command.failed.
	Event string `json:"event"`
	// Reason is why a session closed (by_device, idle_timeout, gateway_restart, replaced, error)
	// or why a command failed (not_connected, no_answer, refused).
	Reason string `json:"reason,omitempty"`
	// Detail is free text: the remote address of an opened session, the error of a close.
	Detail string `json:"detail,omitempty"`
	// Protocol is what the device speaks, on session.opened: jt808 or teltonika.
	Protocol string `json:"protocol,omitempty"`
	// Command is the message id of a command.* entry, written 0x8106.
	Command string `json:"command,omitempty"`
	// RttMs is a command's round trip, on command.answered.
	RttMs *int `json:"rttMs,omitempty"`
}
