// Streamax N9M values read into the contract. Unlike the other protocols, N9M uses standard
// parameter names without a protocol prefix, and every value stays as sent so the
// sensors do the scaling.
package decode

import (
	"encoding/json"
	"math"
	"strconv"
	"time"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// n9mAlarms names the alarm types the captures and standard labels agree on. Only 105 is
// justified: "Truck GPS Alarm" is a GPS fault. Everything else is left to the raw journal
// rather than guessed at.
var n9mAlarms = map[int]string{105: "device_fault"}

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

// N9MAlarm reads the start of an alarm into a contract event; the end returns false. The key
// carries EVTUUID so a resent alarm dedupes. A valid position on the alarm places it there;
// otherwise it stays at the link's last frame.
func (d *Decoder) N9MAlarm(f Frame, a *n9m.Alarm) (contract.Event, bool) {
	if !a.Start {
		return contract.Event{}, false
	}
	kind, ok := n9mAlarms[a.Type]
	if !ok {
		return contract.Event{}, false
	}
	f.ReceivedAt = d.Now()
	if p := a.Position; p != nil {
		f.OccurredAt = p.Time.UTC()
		if p.Valid {
			f.Fix = true
			f.Lat, f.Lon = p.Latitude, p.Longitude
			// S is hundredths of km/h, the same unit as the position.
			f.SpeedKmh = float64(p.Speed) / 100
		}
	} else {
		// CURRENTTIME is device-local wall clock: the capture's P.T 09:16:50 sits beside CURRENTTIME 09:16:45 read as UTC.
		utc := a.Time.UTC()
		f.OccurredAt = time.Date(utc.Year(), utc.Month(), utc.Day(), utc.Hour(), utc.Minute(), utc.Second(), utc.Nanosecond(), d.LocOf(f.Ident)).UTC()
	}
	if f.OccurredAt.IsZero() {
		f.OccurredAt = f.ReceivedAt
	}
	key := f.Ident + ":n9m:" + a.UUID
	return f.event(key, kind, "n9m/"+strconv.Itoa(a.Type), severity(kind, 0)), true
}
