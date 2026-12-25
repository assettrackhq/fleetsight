// The gateway's control surface: routes, the bearer check, and the shapes every handler shares.
// The commands themselves live next door in commands.go, one verb per screen action.
package api

import (
	"context"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/assettrackhq/jt808"

	clockbook "github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/device"
	"github.com/assettrackhq/routly/gateway/internal/ingest"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/n9mlink"
	"github.com/assettrackhq/routly/gateway/internal/pull"
	"github.com/assettrackhq/routly/gateway/internal/rawlog"
	"github.com/assettrackhq/routly/gateway/internal/sink"
)

// DefaultCommandWait is how long a caller waits for a camera to answer. Longer than a round
// trip on a bad modem, shorter than a person's patience.
const DefaultCommandWait = 5 * time.Second

// DefaultFrameWait is how long a still may take: the camera dials the media server after the
// order, usually in three seconds, now and then in thirty.
const DefaultFrameWait = 45 * time.Second

// A parked camera ignores the first order after a quiet spell and takes a later one, as live
// view found: the order is said again on silence, within the platform's ten-second wait.
const (
	commandTries = 3
	tryWait      = 3 * time.Second
)

// maxBody is generous for a command and far too small to be worth abusing.
const maxBody = 1 << 16

type Options struct {
	Token string // the bearer every call must carry; empty refuses every call
	// Server is the JT/T 808 listener; its Sessions is the book every listener writes to.
	Server *ingest.Server
	Sink   *sink.Sink
	// Devices routes each protocol-neutral command to the listener holding the ident.
	Devices device.Router
	// Profiles is what the vendor-profile selector was given, for /healthz to show.
	Profiles string
	// MediaHost is where a camera is told to send video: the JT/T 1078 media server.
	MediaHost string
	MediaTCP  int
	MediaUDP  int
	// AttachHost and AttachPort are echoed to a camera when attachments are asked for by hand.
	AttachHost string
	AttachPort int
	// FTPHost and the three beside it are this gateway's own receiver, which is where a
	// camera is sent when the platform does not name an FTP server of its own.
	FTPHost string
	FTPPort int
	FTPUser string
	FTPPass string
	// Pulls remembers the card windows this gateway ordered, so a file that lands and a
	// result that arrives can both be named.
	Pulls *pull.Registry
	// Live is the media server, for the one action that is not a message to a camera:
	// keeping what it is already sending.
	Live *live.Server
	// N9MLive is the N9M listener's live control. An N9M recorder has no JT/T 808
	// session to carry 0x9101, so its live orders go on the link that holds it.
	N9MLive N9MLive
	// N9MCard is the N9M listener's history, playback and pull side. When nil and
	// N9MLive is the listener, it is taken from N9MLive.
	N9MCard N9MCard
	// HowenReach is the Howen listener's reach probe.
	HowenReach HowenReach
	// N9MRaw sends one raw diagnostic command over that same N9M link.
	N9MRaw N9MRaw
	// Raw is what this build could not read. On the first day of a new camera it is the
	// most interesting screen there is.
	Raw *rawlog.Log
	// Loc is the zone a camera's clock is in until Clocks knows its own: a card search
	// or a playback is in the camera's clock, so a window in UTC is sent in that zone.
	Loc    *time.Location
	Clocks *clockbook.Book
	// CommandWait is how long a call waits for a camera's answer, and FrameWait for a still;
	// zero is DefaultCommandWait and DefaultFrameWait.
	CommandWait time.Duration
	FrameWait   time.Duration

	// framing is the cameras with a still in flight. A camera plays one window at a time, and
	// a second order would cut the first one's stream off. Set by Handler.
	framing *sync.Map
}

// N9MLive is the live side of the N9M listener.
type N9MLive interface {
	Live(ctx context.Context, ident string, channel int, audio, sub, stop bool) error
}

// N9MCard is the N9M listener's history and playback side.
type N9MCard interface {
	PlaybackStream(ctx context.Context, ident string, channel int, from, to time.Time, stream string) (string, error)
	Reach(ctx context.Context, ident string) (int, error)
	StopPlayback(ctx context.Context, ident string, channel int) error
	PlaybackDone(ident string, channel int) <-chan struct{}
	Busy(ident string, channel int) bool
	ListCard(ctx context.Context, ident string, channel int, from, to time.Time) ([]n9mlink.CardClip, error)
}

// HowenReach is the Howen listener's reach probe.
type HowenReach interface {
	Reach(ctx context.Context, ident string) (int, error)
}

// N9MRaw is the diagnostic side of the N9M listener.
type N9MRaw interface {
	Raw(ctx context.Context, ident, module, operation string, parameter json.RawMessage, wait, capture time.Duration) (n9mlink.RawResult, error)
}

func Handler(o Options) http.Handler {
	o.framing = new(sync.Map)
	if o.N9MRaw == nil {
		if raw, ok := o.N9MLive.(N9MRaw); ok {
			o.N9MRaw = raw
		}
	}
	if o.N9MCard == nil {
		if card, ok := o.N9MLive.(N9MCard); ok {
			o.N9MCard = card
		}
	}
	if o.CommandWait <= 0 {
		o.CommandWait = DefaultCommandWait
	}
	if o.FrameWait <= 0 {
		o.FrameWait = DefaultFrameWait
	}
	mux := http.NewServeMux()

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		write(w, http.StatusOK, map[string]any{
			"ok":      true,
			"devices": o.Server.Sessions().Len(),
			"sink":    o.Sink.Stats(),
			// Which cameras run which vendor profile. Read as plain 808 is a silent
			// outcome, and this is where someone asking why checks first.
			"profiles": o.Profiles,
		})
	})
	// Everything the gateway did not understand, most frequent first: unknown messages,
	// unknown additions inside a location report, bodies that would not decode.
	mux.HandleFunc("GET /v1/unknown", func(w http.ResponseWriter, r *http.Request) {
		seen := o.Raw.Seen()
		write(w, http.StatusOK, map[string]any{"rows": seen, "total": len(seen), "overflow": o.Raw.Overflow()})
	})
	// Cameras dialling in that no vehicle has claimed yet: the console's "knocking" list.
	mux.HandleFunc("GET /v1/knocking", func(w http.ResponseWriter, r *http.Request) {
		rows := o.Server.Knocking()
		write(w, http.StatusOK, map[string]any{"rows": rows, "total": len(rows)})
	})
	mux.HandleFunc("GET /v1/devices", func(w http.ResponseWriter, r *http.Request) {
		write(w, http.StatusOK, o.Server.Sessions().Devices())
	})
	mux.HandleFunc("POST /v1/devices/{ident}/live", o.live)
	mux.HandleFunc("POST /v1/devices/{ident}/record", o.record)
	mux.HandleFunc("POST /v1/devices/{ident}/playback", o.playback)
	mux.HandleFunc("POST /v1/devices/{ident}/frame", o.frame)
	mux.HandleFunc("POST /v1/devices/{ident}/playback/stop", o.stopPlayback)
	mux.HandleFunc("POST /v1/devices/{ident}/sd/list", o.listCard)
	mux.HandleFunc("POST /v1/devices/{ident}/sd/upload", o.uploadFromCard)
	mux.HandleFunc("POST /v1/devices/{ident}/attachments", o.attachments)
	mux.HandleFunc("POST /v1/devices/{ident}/talk", o.talk)
	mux.HandleFunc("POST /v1/devices/{ident}/photo", o.photo)
	mux.HandleFunc("POST /v1/devices/{ident}/params", o.setParams)
	mux.HandleFunc("POST /v1/devices/{ident}/params/query", o.queryParams)
	mux.HandleFunc("POST /v1/devices/{ident}/reach", o.reach)
	mux.HandleFunc("POST /v1/devices/{ident}/control", o.control)
	mux.HandleFunc("POST /v1/devices/{ident}/message", o.message)
	mux.HandleFunc("POST /v1/devices/{ident}/ptz", o.ptz)
	mux.HandleFunc("POST /v1/devices/{ident}/command", o.command)
	mux.HandleFunc("POST /v1/devices/{ident}/n9m", o.n9mRaw)

	return auth(o.Token, mux)
}

// window is the time range every card operation takes. Device clocks are local, so the
// platform sends UTC and the gateway converts — the same setting the decoder reads with.
type window struct {
	Channel int       `json:"channel"`
	From    time.Time `json:"from"`
	To      time.Time `json:"to"`
}

// check refuses a window a card cannot be asked for.
func (win window) check(w http.ResponseWriter) bool {
	if !fits(w, "channel", win.Channel, maxByte) {
		return false
	}
	if win.From.IsZero() {
		refuse(w, http.StatusBadRequest, refusal{Error: "from is required", Code: CodeInvalid})
		return false
	}
	if win.To.Before(win.From) {
		refuse(w, http.StatusBadRequest, refusal{Error: "to must not be before from", Code: CodeInvalid})
		return false
	}
	if !clockYearFits(win.From) || !clockYearFits(win.To) {
		refuse(w, http.StatusBadRequest, refusal{Error: "from and to must be in the years 2000 to 2099", Code: CodeInvalid})
		return false
	}
	return true
}

func (w window) from(loc *time.Location) jt808.Time { return clock(w.From, loc) }
func (w window) to(loc *time.Location) jt808.Time   { return clock(w.To, loc) }

// locOf is the zone of the clock of the camera the request names. An N9M recorder's windows
// already travel in UTC and its listener turns them into recorder time once.
func (o Options) locOf(r *http.Request) *time.Location {
	ident := r.PathValue("ident")
	if o.Server != nil && o.Server.Sessions().Has("n9m", ident) {
		return time.UTC
	}
	return o.Clocks.Loc(ident, o.Loc)
}

func clock(t time.Time, loc *time.Location) jt808.Time {
	t = t.In(loc)
	return jt808.Time{
		Year: uint8(t.Year() % 100), Month: uint8(t.Month()), Day: uint8(t.Day()),
		Hour: uint8(t.Hour()), Minute: uint8(t.Minute()), Second: uint8(t.Second()),
	}
}

// clockYearFits says whether t is a year a JT/T 808 two-digit clock can carry.
func clockYearFits(t time.Time) bool {
	year := t.Year()
	return year >= 2000 && year <= 2099
}

// send puts the command on the wire and turns the camera's answer into a response.
// It reports whether the camera answered, so a caller that armed something on the
// way in can take it back when nothing is going to happen.
func send(w http.ResponseWriter, o Options, r *http.Request, id jt808.MsgID, body []byte, want ...jt808.MsgID) bool {
	if !fitsBody(w, body) {
		return false
	}
	ident := r.PathValue("ident")
	started := time.Now()
	msg, err := askAgain(r.Context(), o, ident, id, body, want...)
	if err != nil {
		fail(w, ident, err)
		return false
	}
	if refused(w, ident, id, msg) {
		return false
	}

	out := map[string]any{
		"ident":   ident,
		"command": id.String(),
		"seq":     msg.Header.Serial,
	}
	// Some commands are only useful for what comes back. An answer that will not decode
	// is left out rather than reported: the command itself did reach the camera.
	switch msg.Header.ID {
	case jt808.MsgResourceList:
		var list jt808.ResourceList
		if err := list.Decode(msg.Body); err == nil {
			out["resources"] = resources(list, o.locOf(r))
		}
	case jt808.MsgShootReply:
		var reply jt808.ShootReply
		if err := reply.Decode(msg.Body); err == nil {
			out["result"] = reply.Result
			out["mediaIds"] = reply.IDs
		}
	case jt808.MsgParameterList:
		var list jt808.ParameterList
		if err := list.Decode(msg.Body); err == nil {
			out["params"] = params(list)
		}
	}
	// Evidence that the terminal answered this application message; neither is a human receipt.
	if id == jt808.MsgTextMessage {
		out["terminalResponse"] = "answered"
		out["driverAction"] = "not_reported"
		if r.Pattern == "POST /v1/devices/{ident}/command" {
			out["text"] = "terminal responded"
			out["rttMs"] = int(time.Since(started).Milliseconds())
		}
	}
	write(w, http.StatusOK, out)
	return true
}

// The widths the messages give a number; a caller's value past them would be cut short on
// the wire into a different channel, port or serial.
const (
	maxByte = 1<<8 - 1
	maxWord = 1<<16 - 1
)

// fits answers 400 and reports false when v does not fit in the width the message gives it.
func fits(w http.ResponseWriter, name string, v, max int) bool {
	if v >= 0 && v <= max {
		return true
	}
	refuse(w, http.StatusBadRequest, refusal{Error: fmt.Sprintf("%s must be between 0 and %d", name, max), Code: CodeInvalid})
	return false
}

// fitsBody refuses a message past the length one JT/T 808 frame can declare.
func fitsBody(w http.ResponseWriter, body []byte) bool {
	if len(body) <= jt808.MaxBody-1 {
		return true
	}
	refuse(w, http.StatusBadRequest, refusal{
		Error: fmt.Sprintf("message body must be at most %d bytes", jt808.MaxBody-1),
		Code:  CodeInvalid,
	})
	return false
}

// pullHasChannel answers 409 when a card pull is playing on the channel: any other order for
// it would cut the footage somebody asked for.
func (o Options) pullHasChannel(w http.ResponseWriter, ident string, channel int) bool {
	if o.Live == nil || !o.Live.Pulling(ident, channel) {
		return false
	}
	refuse(w, http.StatusConflict, refusal{Error: "a card pull is playing on this channel", Code: CodeBusy, Ident: ident})
	return true
}

// refused answers 502 when the camera's general reply says no, which is the camera having
// heard the order and declined it: nothing it was told to do is happening.
func refused(w http.ResponseWriter, ident string, id jt808.MsgID, msg *jt808.Message) bool {
	var reply jt808.GeneralReply
	if msg.Header.ID != jt808.MsgTerminalReply || reply.Decode(msg.Body) != nil || reply.Result == jt808.ResultOK {
		return false
	}
	refuse(w, http.StatusBadGateway, refusal{
		Error: fmt.Sprintf("camera refused %s: result %d", id, reply.Result),
		Code:  CodeRefused,
		Ident: ident,
	})
	return true
}

// resource is one window on the card, with its clock turned back into an instant the
// platform can compare against everything else it stores.
type resource struct {
	Channel   int       `json:"channel"`
	From      time.Time `json:"from"`
	To        time.Time `json:"to"`
	SizeBytes int64     `json:"sizeBytes"`
	Stream    int       `json:"stream"`
	Storage   int       `json:"storage"`
	AlarmBits uint64    `json:"alarmBits,omitempty"`
}

func resources(list jt808.ResourceList, loc *time.Location) []resource {
	out := make([]resource, 0, len(list.Items))
	for _, r := range list.Items {
		out = append(out, resource{
			Channel:   int(r.Channel),
			From:      r.From.In(loc).UTC(),
			To:        r.To.In(loc).UTC(),
			SizeBytes: int64(r.Size),
			Stream:    int(r.Stream),
			Storage:   int(r.Storage),
			AlarmBits: r.Alarm,
		})
	}
	return out
}

// setting is one terminal parameter on its way to a screen. The hex is always right;
// number and text are the two readings that are usually what a person wanted, and each
// is left out when the bytes cannot be read that way.
type setting struct {
	ID     uint32  `json:"id"`
	Hex    string  `json:"hex"`
	Number *uint32 `json:"number,omitempty"`
	Text   string  `json:"text,omitempty"`
}

func params(list jt808.ParameterList) []setting {
	out := make([]setting, 0, len(list.Params))
	for _, p := range list.Params {
		s := setting{ID: p.ID, Hex: hex.EncodeToString(p.Value)}
		if n, ok := number(p.Value); ok {
			s.Number = &n
		}
		if printable(p.Value) {
			s.Text = string(p.Value)
		}
		out = append(out, s)
	}
	return out
}

// number reads the widths the standard uses for a numeric setting. Anything else is a
// string, a structure, or a device being creative — all of which stay hex.
func number(v []byte) (uint32, bool) {
	switch len(v) {
	case 1:
		return uint32(v[0]), true
	case 2:
		return uint32(binary.BigEndian.Uint16(v)), true
	case 4:
		return binary.BigEndian.Uint32(v), true
	}
	return 0, false
}

func printable(v []byte) bool {
	if len(v) == 0 {
		return false
	}
	for _, b := range v {
		if b < 0x20 || b > 0x7E {
			return false
		}
	}
	return true
}

func auth(token string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// An empty token refuses everyone: "Bearer " alone must not be a password.
		given, want := []byte(r.Header.Get("Authorization")), []byte("Bearer "+token)
		if token == "" || subtle.ConstantTimeCompare(given, want) != 1 {
			refuse(w, http.StatusUnauthorized, refusal{Error: "unauthorized", Code: CodeUnauthorized})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func read(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(v); err != nil {
		refuse(w, http.StatusBadRequest, refusal{Error: err.Error(), Code: CodeInvalid})
		return false
	}
	return true
}

func write(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

// askAgain asks up to commandTries times while the camera stays silent; a refusal or a camera
// that is not connected is an answer and ends it.
func askAgain(parent context.Context, o Options, ident string, id jt808.MsgID, body []byte, want ...jt808.MsgID) (*jt808.Message, error) {
	var err error
	for range commandTries {
		ctx, cancel := context.WithTimeout(parent, tryWait)
		var msg *jt808.Message
		msg, err = o.Server.Ask(ctx, ident, id, body, want...)
		cancel()
		if err == nil || !errors.Is(err, context.DeadlineExceeded) || parent.Err() != nil {
			return msg, err
		}
	}
	return nil, err
}
