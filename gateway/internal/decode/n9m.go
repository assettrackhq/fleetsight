// Streamax N9M values read into the contract. Unlike the other protocols, N9M uses standard
// parameter names without a protocol prefix, and every value stays as sent so the
// sensors do the scaling.
package decode

import (
	"bytes"
	"encoding/json"
	"math"
	"strconv"
	"time"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/contract"
)

// n9mAlarmKey is a wire ALARMTYPE and, for the DSM family (56), its ST sub-type. Other
// types ignore the sub-type and use zero.
type n9mAlarmKey struct {
	code int
	sub  int
}

// n9mDeviceFault is the one event type N9M alarms raise.
const n9mDeviceFault = "device_fault"

// n9mFaults are the parameters of n9mAlarmNames that say the recorder, a camera or its power is
// at fault: the start of such an alarm raises n9mDeviceFault with the name as detail.reason.
// ADAS and DSM alarms (type 56) report the driver or the road, so none of them is here. Each
// name is in packages/contract/fixtures/device-faults.json.
var n9mFaults = map[string]bool{
	"video.loss.alarm":                true,
	"video.blind.alarm":               true,
	"storage.media.malfunction":       true,
	"gnss.antenna.disconnected.alarm": true,
	"gnss.failure.alarm":              true,
	"low.voltage.alarm":               true,
	"shutdown.alarm":                  true,
}

// n9mAlarmNames maps each Streamax N9M alarm to the standard parameter whose boolean is
// true on start (CMDTYPE 1) and false on end (CMDTYPE 0). A code with no row, including a
// type 56 with a missing or unlisted ST, raises alarm.event instead and is still left to
// the raw journal. Alarms sharing a name share its state: the end of one reads false while
// another is open, and event.uuid tells them apart. The codes other than 105, and the 1-based DSM ST numbering, are
// unconfirmed by a capture.
var n9mAlarmNames = map[n9mAlarmKey]string{
	{code: 0}:   "video.loss.alarm",                // video loss
	{code: 1}:   "video.blind.alarm",               // camera covered / blind
	{code: 2}:   "motion.alarm",                    // motion detection
	{code: 3}:   "storage.media.malfunction",       // storage abnormal
	{code: 7}:   "emergency.alarm",                 // emergency
	{code: 8}:   "speed.alarm.status",              // speed
	{code: 9}:   "low.voltage.alarm",               // low voltage
	{code: 17}:  "geofence.alarm",                  // geofence entry/exit
	{code: 18}:  "acc.alarm",                       // ACC
	{code: 21}:  "gnss.antenna.disconnected.alarm", // GPS antenna
	{code: 33}:  "fatigue.driving.alarm",           // fatigue
	{code: 34}:  "overtime.parking.alarm",          // timeout parking
	{code: 37}:  "illegal.ignition.alarm",          // illegal ignition
	{code: 38}:  "shutdown.alarm",                  // illegal shutdown
	{code: 39}:  "external.alarm.status",           // custom external input
	{code: 42}:  "fuel.alarm",                      // oil
	{code: 46}:  "temperature.alarm",               // temperature abnormal
	{code: 47}:  "temperature.alarm",               // temperature change abnormal
	{code: 51}:  "speed.alarm.status",              // speed (second code)
	{code: 54}:  "dsm.driver.phone.event",          // phone call
	{code: 55}:  "gnss.failure.alarm",              // GPS fault
	{code: 105}: "gnss.failure.alarm",              // Truck GPS Alarm / GPS fault
	{code: 124}: "accelerometer.alarm.event",       // G-sensor abnormal

	{code: 56, sub: 1}:  "dsm.fatigue.event",                 // DSM fatigue
	{code: 56, sub: 2}:  "dsm.driver.missing.event",          // DSM no driver
	{code: 56, sub: 3}:  "dsm.driver.phone.event",            // DSM phone call
	{code: 56, sub: 4}:  "dsm.smoking.event",                 // DSM smoking
	{code: 56, sub: 5}:  "dsm.distraction.event",             // DSM distraction
	{code: 56, sub: 6}:  "adas.lane.departure.event",         // DSM/ADAS lane departure (LDW)
	{code: 56, sub: 7}:  "adas.collision.warning.event",      // ADAS forward collision (FCW)
	{code: 56, sub: 8}:  "adas.traffic.sign.violation.event", // ADAS speed sign violation
	{code: 56, sub: 10}: "adas.distance.event",               // ADAS following too close
	{code: 56, sub: 11}: "dsm.yawning.event",                 // DSM yawning
	{code: 56, sub: 12}: "adas.pedestrian.event",             // ADAS pedestrian collision
	{code: 56, sub: 15}: "adas.lane.departure.event",         // ADAS full-line lane change
	{code: 56, sub: 16}: "dsm.driver.phone.event",            // DSM watching/playing with phone
	{code: 56, sub: 17}: "dsm.seatbelt.event",                // DSM seat belt not fastened
	{code: 56, sub: 18}: "dsm.driver.abnormal.event",         // DSM driver certification failure
	{code: 56, sub: 19}: "adas.blindspot.event",              // ADAS blind spot right
	{code: 56, sub: 20}: "adas.collision.warning.event",      // ADAS forward collision (virtual bumper)
	{code: 56, sub: 21}: "dsm.driver.hands.event",            // DSM both hands off wheel
	{code: 56, sub: 22}: "dsm.driver.hands.event",            // DSM one hand off wheel
	{code: 56, sub: 23}: "dsm.driver.glasses.event",          // DSM glasses blocking
	{code: 56, sub: 24}: "adas.blindspot.event",              // ADAS blind spot left
	{code: 56, sub: 25}: "dsm.driver.abnormal.event",         // DSM passengers interfering with driver
}

// n9mATypeNames are the standard parameter names the ATYPE extra raises on codes 8 and 51.
// The mapping of its values is unconfirmed by a capture. 0 is left out: a captured GPS fault
// carries it too, so it may be a default rather than low speed.
var n9mATypeNames = map[int]string{
	1: "overspeeding.event",
	3: "overspeeding.event",
	4: "harsh.braking.event",
}

// n9mAlarmExtraBooleans maps an alarm code to the extra that raises additional standard
// parameter booleans beside the alarm's own. The extra key names, and the mapping of their
// values, are unconfirmed by a capture.
var n9mAlarmExtraBooleans = map[int]struct {
	key   string
	names map[int]string
}{
	124: {"ACC_DIRECTION", map[int]string{
		3:  "crash.event",
		4:  "rollover.event",
		6:  "harsh.acceleration.event",
		7:  "harsh.braking.event",
		10: "harsh.turn.left.event",
		11: "harsh.turn.right.event",
	}},
	8:  {"ATYPE", n9mATypeNames},
	51: {"ATYPE", n9mATypeNames},
}

// n9mAlarmExtraNumbers maps an alarm code to the extra sent as a number under a standard
// parameter name. The extra key names are unconfirmed by a capture.
var n9mAlarmExtraNumbers = map[int]struct {
	key  string
	name string
}{
	3:   {"ERRORCODE", "storage.error.code"},
	124: {"ACC_DIRECTION", "accelerometer.alarm.enum"},
}

// N9MHealth is what CONNECT tells the platform about the recorder itself.
func (d *Decoder) N9MHealth(info *n9m.ConnectInfo) contract.Health {
	var h contract.Health
	if info.Channels > 0 {
		h.VideoChannels = ptr(info.Channels)
	}
	return h
}

// N9MPosition reads a JSON position from UPDATEIOSTATUS, with its ignition and inputs when
// the report carried them. The position is also the frame the link keeps for alarms without
// a valid fix.
func (d *Decoder) N9MPosition(ident string, p *n9m.Position, ignition *bool, inputs ...[]n9m.Input) (contract.Position, Frame) {
	// S is hundredths of km/h (checked against GPS distance on a moving recorder).
	pos, f := d.n9mPosition(ident, p.Time, p.Latitude, p.Longitude, float64(p.Speed)/100,
		float64(p.Heading), p.Altitude, p.Valid, ignition)
	if len(inputs) > 0 {
		for k, v := range d.N9MInputs(inputs[0]) {
			pos.Params[k] = v
		}
	}
	return pos, f
}

// N9MInputs maps UPDATEIOSTATUSINFO inputs to din.<No> with the state as sent. Names and
// measured values are dropped.
func (d *Decoder) N9MInputs(inputs []n9m.Input) map[string]any {
	out := make(map[string]any, len(inputs))
	for _, in := range inputs {
		out["din."+strconv.Itoa(in.No)] = in.State
	}
	return out
}

// N9MModem maps the modem state in DEVINFOCHANGEUPLOAD's WLM block into Params: the
// signal level and the identifiers when non-empty. An offline modem carries nothing.
func (d *Decoder) N9MModem(modem *n9m.Modem) map[string]any {
	if modem == nil || !modem.Online() {
		return nil
	}
	out := map[string]any{"gsm.signal.level": modem.RSSI}
	if modem.ICCID != "" {
		out["gsm.sim.iccid"] = modem.ICCID
	}
	if modem.IMEI != "" {
		out["device.imei"] = modem.IMEI
	}
	if modem.IMSI != "" {
		out["gsm.sim.imsi"] = modem.IMSI
	}
	return out
}

// N9MBinaryPosition reads the 40-byte binary position frame. It has no validity flag: a
// frame is a fix when either coordinate is non-zero, since a device without one sends zeroes.
func (d *Decoder) N9MBinaryPosition(ident string, p *n9m.BinaryPosition) (contract.Position, Frame) {
	valid := p.Latitude != 0 || p.Longitude != 0
	// Same unit as S: no stored position from a moving recorder reads 100 times off.
	return d.n9mPosition(ident, p.Time, p.Latitude, p.Longitude, float64(p.Speed)/100,
		float64(p.Heading), int(p.Altitude), valid, nil)
}

func (d *Decoder) n9mPosition(ident string, at time.Time, lat, lon, speed, heading float64,
	altitude int, valid bool, ignition *bool) (contract.Position, Frame) {
	now := d.Now()
	at = at.UTC()
	if at.IsZero() {
		at = now
	}
	f := Frame{
		Ident: ident, OccurredAt: at, ReceivedAt: now,
		Fix: valid, Lat: lat, Lon: lon, SpeedKmh: speed,
	}
	params := map[string]any{"position.valid": valid}
	if ignition != nil {
		params["engine.ignition.status"] = *ignition
	}
	pos := contract.Position{
		Ident: ident, OccurredAt: at, ReceivedAt: now,
		Lat: lat, Lon: lon, SpeedKmh: speed,
		// C is hundredths of a degree in the captures (9940 beside a parked vehicle).
		HeadingDeg: int(math.Round(heading / 100)),
		AltitudeM:  altitude,
		Kind:       "live",
		Params:     params,
		UTC:        true,
	}
	return pos, f
}

// N9MTelemetry maps the telemetry fields the product names into Params, in the device's own
// units, and returns GPS.PLANNET when the report carried it. Reports are partial, so the raw
// JSON decides which keys were present: the decoded struct's zeroes cannot tell an absent key
// from a zero value.
func (d *Decoder) N9MTelemetry(m *n9m.Message) (map[string]any, *int, error) {
	if _, err := m.Telemetry(); err != nil {
		return nil, nil, err
	}
	var raw struct {
		GPS *struct {
			Antenna *int `json:"ANTENNA"`
			Plannet *int `json:"PLANNET"`
			Status  *int `json:"STATUS"`
		} `json:"GPS"`
		PowerInfo *struct {
			AccStatus      *int `json:"ACCSTATUS"`
			PowerOffReason *int `json:"POWEROFFREASON"`
		} `json:"POWERINFO"`
		Temp    map[string]float64 `json:"TEMP"`
		Voltage map[string]float64 `json:"VOLTAGE"`
		Comm    []struct {
			Strength *int    `json:"STRENGTH"`
			ICCID    *string `json:"ICCID"`
			IMSI     *string `json:"IMSI"`
			IMEI     *string `json:"IMEI"`
		} `json:"COMMUNICATION"`
		WiFi []struct {
			Strength *int `json:"STRENGTH"`
		} `json:"WIFI"`
		Storage []struct {
			No        *int   `json:"NO"`
			FreeSize  *int64 `json:"FREESIZE"`
			TotalSize *int64 `json:"TOTALSIZE"`
		} `json:"STORAGE"`
		Camera *struct {
			Channels *int `json:"CHN"`
			Status   *int `json:"STATUS"`
		} `json:"CAMERA"`
		Fault *struct {
			Type *int `json:"TYPE"`
		} `json:"FAULT"`
	}
	if err := json.Unmarshal(m.Raw(), &raw); err != nil {
		return nil, nil, err
	}

	out := map[string]any{}
	var satellites *int
	if raw.PowerInfo != nil {
		if raw.PowerInfo.AccStatus != nil {
			out["engine.ignition.status"] = *raw.PowerInfo.AccStatus != 0
		}
		if raw.PowerInfo.PowerOffReason != nil {
			out["power.off.reason"] = *raw.PowerInfo.PowerOffReason
		}
	}
	if v, ok := raw.Voltage["MAIN"]; ok {
		out["external.powersource.voltage"] = v
	}
	if v, ok := raw.Temp["RTC"]; ok {
		out["device.temperature"] = v
	}
	if len(raw.Comm) > 0 {
		c := raw.Comm[0]
		if c.Strength != nil {
			out["gsm.signal.level"] = *c.Strength
		}
		if c.ICCID != nil && *c.ICCID != "" {
			out["gsm.sim.iccid"] = *c.ICCID
		}
		if c.IMSI != nil && *c.IMSI != "" {
			out["gsm.sim.imsi"] = *c.IMSI
		}
		if c.IMEI != nil && *c.IMEI != "" {
			out["device.imei"] = *c.IMEI
		}
	}
	if len(raw.WiFi) > 0 && raw.WiFi[0].Strength != nil {
		out["wifi.signal.level"] = *raw.WiFi[0].Strength
	}
	if raw.GPS != nil {
		if raw.GPS.Antenna != nil {
			out["gnss.antenna.status"] = *raw.GPS.Antenna
		}
		if raw.GPS.Status != nil {
			out["gnss.status"] = *raw.GPS.Status
		}
		if raw.GPS.Plannet != nil {
			satellites = ptr(*raw.GPS.Plannet)
		}
	}
	for i, s := range raw.Storage {
		no := i
		if s.No != nil {
			no = *s.No
		}
		if no < 0 || no > 15 {
			continue
		}
		if s.FreeSize != nil {
			out["storage.media.free.size."+strconv.Itoa(no+1)] = *s.FreeSize
		}
		if s.TotalSize != nil {
			out["storage.media.total.size."+strconv.Itoa(no+1)] = *s.TotalSize
		}
	}
	if raw.Camera != nil {
		if raw.Camera.Channels != nil {
			out["video.channel.bitmask"] = *raw.Camera.Channels
		}
		if raw.Camera.Status != nil {
			out["camera.status"] = *raw.Camera.Status
		}
	}
	if raw.Fault != nil && raw.Fault.Type != nil {
		out["fault.code"] = *raw.Fault.Type
	}
	return out, satellites, nil
}

func n9mExtraNumber(extra map[string]json.RawMessage, key string) (json.Number, bool) {
	raw, ok := extra[key]
	if !ok {
		return "", false
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return "", false
	}
	n, ok := v.(json.Number)
	return n, ok
}

func n9mExtraInt(extra map[string]json.RawMessage, key string) (int, bool) {
	n, ok := n9mExtraNumber(extra, key)
	if !ok {
		return 0, false
	}
	v, err := strconv.Atoi(n.String())
	if err != nil {
		return 0, false
	}
	return v, true
}

func n9mAlarmKeyOf(a *n9m.Alarm) (n9mAlarmKey, bool) {
	key := n9mAlarmKey{code: a.Type}
	sub, hasSub := n9mExtraInt(a.Extra, "ST")
	if a.Type == 56 {
		if !hasSub {
			return key, false
		}
		key.sub = sub
	}
	_, ok := n9mAlarmNames[key]
	return key, ok
}

// N9MAlarmKnown reports whether the alarm has a parameter row in the standard-name table.
func (d *Decoder) N9MAlarmKnown(a *n9m.Alarm) bool {
	_, ok := n9mAlarmKeyOf(a)
	return ok
}

// N9MAlarmParams maps an alarm to standard parameters: the type, UUID, CMDTYPE as
// alarm.state.enum and optional sub-type always, the alarm's boolean (or alarm.event when
// the table has no row) true on start (CMDTYPE 1) and false on end (CMDTYPE 0), the
// booleans and numbers its extras name, and the documented G-sensor extras when present.
// Other CMDTYPEs omit the booleans. Values stay as sent.
func (d *Decoder) N9MAlarmParams(a *n9m.Alarm) map[string]any {
	out := map[string]any{
		"alarm.type":       a.Type,
		"event.uuid":       a.UUID,
		"alarm.state.enum": a.CmdType,
	}
	if sub, ok := n9mExtraInt(a.Extra, "ST"); ok {
		out["alarm.subtype"] = sub
	}
	if key, ok := n9mAlarmKeyOf(a); ok {
		n9mAlarmBool(out, n9mAlarmNames[key], a.CmdType)
	} else {
		n9mAlarmBool(out, "alarm.event", a.CmdType)
	}
	if e, ok := n9mAlarmExtraBooleans[a.Type]; ok {
		if a.CmdType == 0 {
			// A captured end leaves out extras its start carried, so an end clears every name.
			for _, name := range e.names {
				out[name] = false
			}
		} else if v, ok := n9mExtraInt(a.Extra, e.key); ok {
			if name, ok := e.names[v]; ok {
				n9mAlarmBool(out, name, a.CmdType)
			}
		}
	}
	if e, ok := n9mAlarmExtraNumbers[a.Type]; ok {
		if v, ok := n9mExtraInt(a.Extra, e.key); ok {
			out[e.name] = v
		}
	}
	for extra, name := range map[string]string{
		"ACC_X": "x.acceleration",
		"ACC_Y": "y.acceleration",
		"ACC_Z": "z.acceleration",
	} {
		if n, ok := n9mExtraNumber(a.Extra, extra); ok {
			if v, err := n.Float64(); err == nil {
				out[name] = v
			}
		}
	}
	return out
}

func n9mAlarmBool(out map[string]any, name string, cmdType int) {
	switch cmdType {
	case 1:
		out[name] = true
	case 0:
		out[name] = false
	}
}

// N9MAlarmPosition builds the position an alarm carries. A fix on the alarm places it
// there; otherwise it copies the link's last fix when the alarm is not older than it, so
// alarms arrive with a place without rewriting the unit's past track.
func (d *Decoder) N9MAlarmPosition(ident string, lastFix contract.Position, a *n9m.Alarm) contract.Position {
	now := d.Now()
	at := d.n9mAlarmTime(ident, a)
	if at.IsZero() {
		at = now
	}
	pos := contract.Position{
		Ident: ident, OccurredAt: at, ReceivedAt: now,
		Kind:   "live",
		Params: map[string]any{},
		UTC:    true,
	}
	if p := a.Position; p != nil && p.Valid {
		pos.Lat, pos.Lon = p.Latitude, p.Longitude
		pos.SpeedKmh = float64(p.Speed) / 100
		pos.HeadingDeg = int(math.Round(float64(p.Heading) / 100))
		pos.AltitudeM = p.Altitude
		pos.Params["position.valid"] = true
	} else {
		pos.Params["position.valid"] = false
		// An alert that looks at zones hears only positions with a place, and a late alarm
		// must not put the unit's current place into its past track.
		if !lastFix.OccurredAt.IsZero() && !at.Before(lastFix.OccurredAt.Add(-time.Minute)) {
			pos.Lat, pos.Lon = lastFix.Lat, lastFix.Lon
			pos.SpeedKmh = lastFix.SpeedKmh
			pos.HeadingDeg = lastFix.HeadingDeg
			pos.AltitudeM = lastFix.AltitudeM
		}
	}
	// N9M times are whole seconds and the server drops one repeating (ident, time), so CMDNO places an alarm in the 100..549 ms band, clear of ordinary positions (0..99 ms) and of ends (550..999 ms) whatever CMDNO wraps to; a resend keeps its time. n9mAlarmTime answers at most Slack - 1 s ahead of receipt and a zero answer falls back to receipt here, so adding any offset below 1 s stays below receipt + Slack without a clamp.
	offset := time.Duration(a.CmdNo%450+100) * time.Millisecond
	if a.CmdType == 0 {
		offset = time.Duration(a.CmdNo%450+550) * time.Millisecond
	}
	pos.OccurredAt = pos.OccurredAt.Add(offset)
	return pos
}

// n9mWall is t's written wall clock read as UTC, without applying its zone.
func n9mWall(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), time.UTC)
}

// n9mWallIn reads a written wall clock in loc and returns its UTC instant.
func n9mWallIn(wall time.Time, loc *time.Location) time.Time {
	return time.Date(wall.Year(), wall.Month(), wall.Day(), wall.Hour(), wall.Minute(), wall.Second(), wall.Nanosecond(), loc).UTC()
}

// n9mCurrentTime reads CURRENTTIME, epoch seconds: as UTC when that lies within the slack of
// the receipt, or as the recorder's local wall clock written as epoch seconds when that does.
// When neither fits and UTC lies ahead of receipt by more than the slack, UTC is impossible:
// a lead up to ZoneStep is a fast clock, since zones differ by at least that, and takes receipt;
// beyond that use the recorder's clock if that is not ahead, else receipt. Otherwise UTC is
// kept. A late alarm whose CURRENTTIME is local cannot be told from UTC here, because both lie
// behind the receipt; P.T only proves the same clock, not the zone, so that case can still read
// as UTC.
func (d *Decoder) n9mCurrentTime(a *n9m.Alarm, now time.Time, loc *time.Location) (time.Time, bool) {
	utc := a.Time.UTC()
	if clock.WithinSlack(utc, now) {
		return utc, false
	}
	local := n9mWallIn(n9mWall(a.Time), loc)
	if clock.WithinSlack(local, now) {
		return local, true
	}
	if lead := utc.Sub(now); lead > clock.Slack {
		if lead <= clock.ZoneStep {
			return now, false
		}
		if !local.After(now) {
			return local, true
		}
		return now, false
	}
	return utc, false
}

// n9mAlarmTime is the alarm's one clock for its event and position: P.T and CURRENTTIME are
// compared as written wall clocks before any zone, P.T is read in the location it was parsed
// with, and CURRENTTIME is read as UTC or the recorder's zone. P.T in the zone agreeing with UTC
// CURRENTTIME proves that reading; otherwise CURRENTTIME is used when the two disagree. No time
// is stored more than Slack ahead of receipt: one beyond receipt + Slack becomes the receipt,
// and one in the last second before that limit becomes limit - 1 s so the CMDNO offset still
// stays below receipt + Slack. The first time is remembered per unit, UUID and CMDTYPE, so a
// resend keeps it even when receipt has moved the message into another branch; an empty UUID
// is never remembered.
func (d *Decoder) n9mAlarmTime(ident string, a *n9m.Alarm) time.Time {
	if a.UUID != "" {
		if at, ok := d.alarmTimes.kept(ident, a); ok {
			return at
		}
	}
	now := d.Now()
	loc := d.LocOf(ident)
	var pWall time.Time
	if p := a.Position; p != nil {
		loc = p.Time.Location()
		pWall = n9mWall(p.Time)
	}
	cur, curLocal := d.n9mCurrentTime(a, now, loc)
	at := cur
	if p := a.Position; p != nil {
		pLocal := n9mWallIn(pWall, loc)
		switch {
		case clock.WithinSlack(pWall, n9mWall(a.Time)):
			if curLocal {
				at = pLocal
			} else {
				at = pWall
			}
		case clock.WithinSlack(pLocal, a.Time.UTC()):
			at = pLocal
		case clock.WithinSlack(pLocal, cur):
			at = pLocal
		default:
			// Neither agrees, so P may be an old fix: CURRENTTIME is the alarm's own time.
			at = cur
		}
	}
	if limit := now.Add(clock.Slack); at.After(limit) {
		at = now
	} else if ceiling := limit.Add(-time.Second); at.After(ceiling) {
		at = ceiling
	}
	if a.UUID != "" {
		return d.alarmTimes.keep(ident, a, at)
	}
	return at
}

// N9MAlarm reads the start of a fault into a contract event that names it; an end, and an alarm
// that is no fault, return false. The key carries EVTUUID so a resent alarm dedupes. A valid
// position on the alarm places it there; otherwise it stays at the link's last frame.
func (d *Decoder) N9MAlarm(f Frame, a *n9m.Alarm) (contract.Event, bool) {
	name, _ := n9mAlarmKeyOf(a)
	fault := n9mAlarmNames[name]
	if !a.Start || !n9mFaults[fault] {
		return contract.Event{}, false
	}
	f.ReceivedAt = d.Now()
	f.OccurredAt = d.n9mAlarmTime(f.Ident, a)
	if p := a.Position; p != nil && p.Valid {
		f.Fix = true
		f.Lat, f.Lon = p.Latitude, p.Longitude
		// S is hundredths of km/h, the same unit as the position.
		f.SpeedKmh = float64(p.Speed) / 100
	}
	if f.OccurredAt.IsZero() {
		f.OccurredAt = f.ReceivedAt
	}
	key := f.Ident + ":n9m:" + a.UUID
	e := f.event(key, n9mDeviceFault, "n9m/"+strconv.Itoa(a.Type))
	e.Detail = map[string]any{"reason": fault}
	e.UTC = true
	return e, true
}
