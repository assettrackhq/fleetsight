// One verb per thing a person does on a screen: go live, play back, see the card, pull from it.
// Each builds the message the standard defines and hands it to the camera; none of them decide policy.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/jsatl"
	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/routly/gateway/internal/device"
	"github.com/assettrackhq/routly/gateway/internal/howenlink"
	"github.com/assettrackhq/routly/gateway/internal/ingest"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/n9mlink"
	"github.com/assettrackhq/routly/gateway/internal/pull"
)

// live asks the camera to open a stream to the media server, which the platform plays from.
func (o Options) live(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Channel *int `json:"channel"`
		Audio   bool `json:"audio"`
		Sub     bool `json:"sub"`
		Stop    bool `json:"stop"`
		// Record keeps the stream as one file. It is armed here and acts when the
		// camera dials, so one call replaces start-then-record and its race.
		Record bool `json:"record"`
	}
	if !read(w, r, &in) {
		return
	}
	ident := r.PathValue("ident")
	// Protocol comes from the session the ident holds: the gateway keeps no unit
	// registry of its own, and N9M DSNOs are alphanumeric so they do not collide
	// with the digits a JT/T 808 terminal is named by.
	n9m := o.Server.Sessions().Has("n9m", ident)
	channel := 0
	if in.Channel != nil {
		channel = *in.Channel
	}
	if n9m {
		if in.Channel == nil {
			channel = 1
		}
		if channel < 1 || channel > 31 {
			refuse(w, http.StatusBadRequest, refusal{Error: "channel must be between 1 and 31 for an N9M recorder", Code: CodeInvalid})
			return
		}
	} else if !fits(w, "channel", channel, maxByte) {
		return
	}

	// A card pull plays on the same channel live would, so a viewer's order would stop it,
	// restart it as live, or take over its recording. The pull has the channel until it ends.
	if o.pullHasChannel(w, ident, channel) {
		return
	}
	if in.Stop {
		if o.Live != nil {
			o.Live.DisarmRecord(ident, channel)
		}
		if n9m {
			if o.N9MLive == nil {
				refuse(w, http.StatusServiceUnavailable, refusal{Error: "no N9M listener in this process", Code: CodeUnavailable})
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), o.CommandWait)
			err := o.N9MLive.Live(ctx, ident, channel, in.Audio, in.Sub, true)
			cancel()
			if err != nil {
				n9mLiveFail(w, ident, err)
				return
			}
			write(w, http.StatusOK, map[string]any{"ident": ident, "command": "CLOSE"})
			return
		}
		p := jt808.LiveControl{Channel: uint8(channel), Command: 0}
		send(w, o, r, jt808.MsgLiveControl, p.AppendBody(nil))
		return
	}
	if o.Live != nil {
		o.Live.PlayingCard(ident, channel, false)
	}
	if in.Record && o.Live != nil {
		o.Live.ArmRecord(ident, channel)
	}
	if n9m {
		if o.N9MLive == nil {
			if in.Record && o.Live != nil {
				o.Live.DisarmRecord(ident, channel)
			}
			refuse(w, http.StatusServiceUnavailable, refusal{Error: "no N9M listener in this process", Code: CodeUnavailable})
			return
		}
		// Like the JT/T 1078 order below, main is the default and sub asks for the
		// lower-resolution stream.
		ctx, cancel := context.WithTimeout(r.Context(), o.CommandWait)
		err := o.N9MLive.Live(ctx, ident, channel, in.Audio, in.Sub, false)
		cancel()
		if err != nil {
			if in.Record && o.Live != nil {
				o.Live.DisarmRecord(ident, channel)
			}
			n9mLiveFail(w, ident, err)
			return
		}
		write(w, http.StatusOK, map[string]any{"ident": ident, "command": "REQUESTALIVEVIDEO"})
		return
	}
	p := jt808.LiveVideo{
		Host:    o.MediaHost,
		TCPPort: uint16(o.MediaTCP),
		UDPPort: uint16(o.MediaUDP),
		Channel: uint8(channel),
		Data:    pick(in.Audio, jt808.AudioAndVideo, jt808.VideoOnly),
		// A sub stream is the one a phone can watch on mobile data.
		Stream: pick(in.Sub, jt808.SubStream, jt808.MainStream),
	}
	if !send(w, o, r, jt808.MsgLiveVideo, p.AppendBody(nil)) && in.Record && o.Live != nil {
		// The camera never got the order — offline, refused — so the intent must
		// not linger into a later plain start and record by surprise.
		o.Live.DisarmRecord(ident, channel)
	}
}

// cardWindowDays is how many recorder-local days an N9M card window can touch. The
// recorder's zone is not known to the API, so a UTC window can span one extra local
// day; each day is one QUERYFILELIST round trip, so CommandWait is allowed per day.
func cardWindowDays(from, to time.Time) int {
	span := to.Sub(from)
	if span <= 0 {
		return 1
	}
	return int((span+24*time.Hour-1)/(24*time.Hour)) + 1
}

// maxCardWaitDays caps the card operation budget at four CommandWaits: the console
// window spans three or four recorder days, and a longer window must not hold
// identLock past the API's write timeout or the server's gateway deadline.
const maxCardWaitDays = 4

// cardWait is the time budget for an N9M card operation over a window.
func (o Options) cardWait(from, to time.Time) time.Duration {
	days := cardWindowDays(from, to)
	if days > maxCardWaitDays {
		days = maxCardWaitDays
	}
	return o.CommandWait * time.Duration(days)
}

// n9mLiveFail turns an N9M live order failure into the same refusal a JT/T 808 order
// gives: not connected, the recorder's own refusal, silence, or a broken link.
func n9mLiveFail(w http.ResponseWriter, ident string, err error) {
	switch {
	case errors.Is(err, n9mlink.ErrNotConnected):
		refuse(w, http.StatusConflict, refusal{Error: err.Error(), Code: CodeNotConnected, Ident: ident})
	case errors.Is(err, n9mlink.ErrBusy), errors.Is(err, n9mlink.ErrRawBusy), errors.Is(err, n9mlink.ErrClockUnknown):
		refuse(w, http.StatusConflict, refusal{Error: err.Error(), Code: CodeBusy, Ident: ident})
	case errors.Is(err, n9mlink.ErrRefused):
		refuse(w, http.StatusBadGateway, refusal{Error: err.Error(), Code: CodeRefused, Ident: ident})
	case errors.Is(err, n9mlink.ErrNoRecording):
		refuse(w, http.StatusNotFound, refusal{Error: err.Error(), Code: CodeNotFound, Ident: ident})
	case errors.Is(err, n9mlink.ErrCardWindowTooLong), errors.Is(err, n9m.ErrCommand):
		refuse(w, http.StatusBadRequest, refusal{Error: err.Error(), Code: CodeInvalid, Ident: ident})
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		refuse(w, http.StatusGatewayTimeout, refusal{Error: err.Error(), Code: CodeNoAnswer, Ident: ident})
	default:
		refuse(w, http.StatusBadGateway, refusal{Error: err.Error(), Code: CodeFailed, Ident: ident})
	}
}

// record keeps the stream a camera is already pushing. It touches no camera at all — the
// video is on its way regardless, and this only decides whether a copy of it is written.
// One file for a session, not the thousand one-second segments a player is fed from.
func (o Options) record(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Channel int   `json:"channel"`
		Stop    *bool `json:"stop"`
	}
	if !read(w, r, &in) || !fits(w, "channel", in.Channel, maxByte) {
		return
	}
	if o.Live == nil {
		refuse(w, http.StatusServiceUnavailable, refusal{Error: "no media server in this process", Code: CodeUnavailable})
		return
	}

	ident := r.PathValue("ident")
	if o.pullHasChannel(w, ident, in.Channel) {
		return
	}
	if in.Stop != nil && !*in.Stop {
		// An idle order must not reopen a recorder whose ffmpeg ended: its actual state is
		// what lets a console end its timer even while the pictures are still coming.
		write(w, http.StatusOK, map[string]any{"ident": ident, "channel": in.Channel, "recording": o.Live.Recording(ident, in.Channel)})
		return
	}
	rec, err := o.Live.Record(ident, in.Channel, in.Stop == nil)
	if errors.Is(err, live.ErrNothingToRecord) {
		refuse(w, http.StatusNotFound, refusal{Error: err.Error(), Code: CodeNotFound, Ident: ident})
		return
	}
	writing := errors.Is(err, live.ErrStillWriting)
	if err != nil && !writing {
		fail(w, ident, err)
		return
	}
	answer := map[string]any{"ident": ident, "channel": in.Channel, "recording": in.Stop == nil}
	if writing {
		answer["writing"] = true
	}
	if rec != nil {
		answer["startedAt"] = rec.StartedAt
		answer["endedAt"] = rec.EndedAt
		answer["sizeBytes"] = rec.SizeBytes
		answer["durationMs"] = rec.DurationMs()
	}
	write(w, http.StatusOK, answer)
}

// playbackMargin is how long past the window a pull's recording may run: the camera dials in
// a few seconds after the order, and a modem stalls now and then.
const playbackMargin = 45 * time.Second

// n9mPullSafety is the safety cap on an N9M card pull. Playback itself ends the pull when
// its session ends (endPlayback); this only bounds a session that never ends.
const n9mPullSafety = 2 * time.Minute

// playback streams what is on the card instead of uploading it.
func (o Options) playback(w http.ResponseWriter, r *http.Request) {
	var in struct {
		window
		// Record keeps the played-back footage the same way live does: armed now,
		// it starts when the camera dials into the media server.
		Record bool `json:"record"`
		// RequestID makes the recording the answer to the platform's card pull.
		RequestID string `json:"requestId"`
		// Stream picks the card's recording: "main" (HD) or "sub" (SD); empty lets the camera pick.
		Stream string `json:"stream"`
	}
	if !read(w, r, &in) || !in.check(w) {
		return
	}
	ident := r.PathValue("ident")
	n9m := o.Server.Sessions().Has("n9m", ident)
	if n9m && (in.Channel < 1 || in.Channel > 31) {
		refuse(w, http.StatusBadRequest, refusal{Error: "channel must be between 1 and 31 for an N9M recorder", Code: CodeInvalid})
		return
	}
	if o.pullHasChannel(w, ident, in.Channel) {
		return
	}
	if n9m {
		if o.N9MCard == nil {
			refuse(w, http.StatusServiceUnavailable, refusal{Error: "no N9M listener in this process", Code: CodeUnavailable})
			return
		}
		// Stop an existing playback before arming the new pull: its endPlayback ends
		// the channel's feed, which would otherwise end the recording armed here.
		ctxStop, cancelStop := context.WithTimeout(r.Context(), o.CommandWait)
		_ = o.N9MCard.StopPlayback(ctxStop, ident, in.Channel)
		cancelStop()
	}
	if o.Live != nil {
		o.Live.PlayingCard(ident, in.Channel, true)
	}
	var cutoff *time.Timer
	if in.Record && o.Live != nil {
		o.Live.ArmPull(ident, in.Channel, live.Arm{RequestID: in.RequestID, FootageAt: in.From})
		if in.RequestID != "" {
			// Cameras keep streaming past the window, or never hang up at all: the recording
			// ends when the window has played, with a margin for the camera dialling in.
			margin := playbackMargin
			if n9m {
				margin = n9mPullSafety
			}
			channel, requestID := in.Channel, in.RequestID
			cutoff = time.AfterFunc(in.To.Sub(in.From)+margin, func() {
				o.Live.EndPull(ident, channel, requestID)
			})
		}
	}
	undo := func() {
		if cutoff != nil {
			cutoff.Stop()
		}
		if o.Live != nil {
			o.Live.PlayingCard(ident, in.Channel, false)
			if in.Record {
				o.Live.DisarmRecord(ident, in.Channel)
				o.Live.EndPull(ident, in.Channel, in.RequestID)
			}
		}
	}
	if n9m {
		ctx, cancel := context.WithTimeout(r.Context(), o.cardWait(in.From, in.To))
		_, err := o.N9MCard.PlaybackStream(ctx, ident, in.Channel, in.From, in.To, in.Stream)
		cancel()
		if err != nil {
			undo()
			n9mLiveFail(w, ident, err)
			return
		}
		if cutoff != nil {
			channel, requestID := in.Channel, in.RequestID
			done := o.N9MCard.PlaybackDone(ident, channel)
			go func() {
				<-done
				o.Live.EndPull(ident, channel, requestID)
				cutoff.Stop()
			}()
		}
		write(w, http.StatusOK, map[string]any{"ident": ident, "command": "REQUESTREMOTEPLAYBACK"})
		return
	}
	p := jt808.Playback{
		Host:    o.MediaHost,
		TCPPort: uint16(o.MediaTCP),
		UDPPort: uint16(o.MediaUDP),
		Channel: uint8(in.Channel),
		Stream:  map[string]uint8{"main": jt808.CardStreamMain, "sub": jt808.CardStreamSub}[in.Stream],
		From:    in.from(o.locOf(r)),
		To:      in.to(o.locOf(r)),
	}
	body := p.AppendBody(nil)
	if !send(w, o, r, jt808.MsgPlayback, body) {
		if cutoff != nil {
			cutoff.Stop()
		}
		if o.Live != nil {
			o.Live.PlayingCard(ident, in.Channel, false)
			if in.Record {
				o.Live.DisarmRecord(ident, in.Channel)
				o.Live.EndPull(ident, in.Channel, in.RequestID)
			}
		}
		return
	}
	if o.Live == nil {
		return
	}
	// A parked camera answers the first order and does nothing, the way it ignores live view's
	// first one; and a camera plays one channel of its card at a time, dropping an order that
	// lands while it is still closing the last. A stop clears a viewer's order, so nothing is
	// played again after it.
	pending := func() bool { return o.Live.CardAsked(ident, in.Channel) }
	if in.RequestID != "" {
		pending = func() bool { return !o.Live.Streaming(ident, in.Channel) && o.Live.Pulling(ident, in.Channel) }
	}
	go o.playAgain(ident, body, pending)
}

// playAgainEvery is how long a card order waits for the camera to dial before saying it again.
const playAgainEvery = 4 * time.Second

// playAgain repeats a card order while pending says its stream has not come.
func (o Options) playAgain(ident string, body []byte, pending func() bool) {
	for range commandTries - 1 {
		time.Sleep(playAgainEvery)
		if !pending() {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), o.CommandWait)
		_, _ = o.Server.Ask(ctx, ident, jt808.MsgPlayback, body)
		cancel()
	}
}

// listCard asks what the card actually holds for a window — the list a person picks from.
func (o Options) listCard(w http.ResponseWriter, r *http.Request) {
	var in window
	if !read(w, r, &in) || !in.check(w) {
		return
	}
	ident := r.PathValue("ident")
	if o.Server.Sessions().Has("n9m", ident) {
		if in.Channel > 31 {
			refuse(w, http.StatusBadRequest, refusal{Error: "channel must be between 0 and 31 for an N9M recorder", Code: CodeInvalid})
			return
		}
		if o.N9MCard == nil {
			refuse(w, http.StatusServiceUnavailable, refusal{Error: "no N9M listener in this process", Code: CodeUnavailable})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), o.cardWait(in.From, in.To))
		clips, err := o.N9MCard.ListCard(ctx, ident, in.Channel, in.From, in.To)
		cancel()
		if err != nil {
			n9mLiveFail(w, ident, err)
			return
		}
		out := make([]resource, 0, len(clips))
		for _, c := range clips {
			out = append(out, resource{
				Channel: c.Channel, From: c.From.UTC(), To: c.To.UTC(),
				SizeBytes: c.SizeBytes, Stream: c.Stream, Storage: c.Storage,
			})
		}
		write(w, http.StatusOK, map[string]any{"ident": ident, "command": "QUERYFILELIST", "resources": out})
		return
	}
	p := jt808.QueryResources{
		Channel: uint8(in.Channel),
		From:    in.from(o.locOf(r)),
		To:      in.to(o.locOf(r)),
	}
	send(w, o, r, jt808.MsgQueryResources, p.AppendBody(nil), jt808.MsgResourceList)
}

// uploadFromCard is the SdRequest of the contract: pull a window off the card over FTP.
//
// Two things here are the whole economics of the platform. The stream: the sub stream is
// five times lighter and answers "what happened", so it is what a request gets unless the
// platform asks for the main one. And when: a camera told to wait for the yard sends the
// same file for nothing, because the bytes never touch a SIM.
//
// The camera is not waited on. A 0x1206 arrives when the upload has finished, which is
// minutes away on a modem — the acknowledgement is what says the order was taken, and the
// result comes back through the sink when the camera has something to say.
func (o Options) uploadFromCard(w http.ResponseWriter, r *http.Request) {
	var in struct {
		window
		// RequestID is the platform's row. It becomes the directory the camera uploads
		// into, which is how the file that lands is tied back to who asked for it.
		RequestID string `json:"requestId"`
		Stream    string `json:"stream"`
		When      string `json:"when"`
		Audio     bool   `json:"audio"`
		Host      string `json:"host"`
		Port      int    `json:"port"`
		User      string `json:"user"`
		Pass      string `json:"pass"`
		Path      string `json:"path"`
	}
	if !read(w, r, &in) || !in.check(w) {
		return
	}

	ident := r.PathValue("ident")
	if o.Server.Sessions().Has("n9m", ident) {
		// N9M has no FTP upload command: a window comes off its card as a playback kept
		// by the same media writer, with the pull's request id on the clip.
		if in.Channel < 1 || in.Channel > 31 {
			refuse(w, http.StatusBadRequest, refusal{Error: "channel must be between 1 and 31 for an N9M recorder", Code: CodeInvalid})
			return
		}
		if o.N9MCard == nil {
			refuse(w, http.StatusServiceUnavailable, refusal{Error: "no N9M listener in this process", Code: CodeUnavailable})
			return
		}
		if o.pullHasChannel(w, ident, in.Channel) {
			return
		}
		// Stop an existing playback before arming the new pull: its endPlayback ends
		// the channel's feed, which would otherwise end the recording armed here.
		ctxStop, cancelStop := context.WithTimeout(r.Context(), o.CommandWait)
		_ = o.N9MCard.StopPlayback(ctxStop, ident, in.Channel)
		cancelStop()
		var cutoff *time.Timer
		if o.Live != nil {
			o.Live.PlayingCard(ident, in.Channel, true)
			o.Live.ArmPull(ident, in.Channel, live.Arm{RequestID: in.RequestID, FootageAt: in.From})
			if in.RequestID != "" {
				channel, requestID := in.Channel, in.RequestID
				cutoff = time.AfterFunc(in.To.Sub(in.From)+n9mPullSafety, func() {
					o.Live.EndPull(ident, channel, requestID)
				})
			}
		}
		undo := func() {
			if cutoff != nil {
				cutoff.Stop()
			}
			if o.Live != nil {
				o.Live.PlayingCard(ident, in.Channel, false)
				o.Live.DisarmRecord(ident, in.Channel)
				o.Live.EndPull(ident, in.Channel, in.RequestID)
			}
		}
		ctx, cancel := context.WithTimeout(r.Context(), o.cardWait(in.From, in.To))
		_, err := o.N9MCard.PlaybackStream(ctx, ident, in.Channel, in.From, in.To, in.Stream)
		cancel()
		if err != nil {
			undo()
			n9mLiveFail(w, ident, err)
			return
		}
		if cutoff != nil {
			channel, requestID := in.Channel, in.RequestID
			done := o.N9MCard.PlaybackDone(ident, channel)
			go func() {
				<-done
				o.Live.EndPull(ident, channel, requestID)
				cutoff.Stop()
			}()
		}
		write(w, http.StatusOK, map[string]any{"ident": ident, "command": "REQUESTREMOTEPLAYBACK"})
		return
	}

	// The platform may name an FTP server of its own; with none named the camera is sent
	// to this gateway's receiver, which is where the bytes are wanted anyway.
	host, port, user, pass := in.Host, in.Port, in.User, in.Pass
	if host == "" {
		host, port, user, pass = o.FTPHost, o.FTPPort, o.FTPUser, o.FTPPass
	}
	if host == "" {
		refuse(w, http.StatusBadRequest, refusal{
			Error: "no FTP target: set FS_FTP_PUBLIC_HOST on the gateway or send a host",
			Code:  CodeInvalid,
		})
		return
	}

	if !fits(w, "port", port, maxWord) {
		return
	}

	path := in.Path
	if path == "" {
		path = "/"
		if in.RequestID != "" {
			path = "/" + in.RequestID
		}
	}

	if !fits(w, "host", len(host), maxByte) || !fits(w, "user", len(user), maxByte) ||
		!fits(w, "pass", len(pass), maxByte) || !fits(w, "path", len(path), maxByte) {
		return
	}

	p := jt808.FTPUpload{
		Host:     host,
		Port:     uint16(port),
		User:     user,
		Password: pass,
		Path:     path,
		Channel:  uint8(in.Channel),
		From:     in.from(o.locOf(r)),
		To:       in.to(o.locOf(r)),
		Media:    pick(in.Audio, jt808.CardAudioAndVideo, jt808.CardVideoOnly),
		Stream:   pick(in.Stream == "main", jt808.CardStreamMain, jt808.CardStreamSub),
		When:     uploadWhen(in.When),
	}

	ctx, cancel := context.WithTimeout(r.Context(), o.CommandWait)
	defer cancel()

	// The pull is known before the order leaves: a camera may open the FTP connection
	// before its acknowledgement reaches this handler, and the receiver files the clip
	// under the request's channel and window only if it finds the pull.
	remember := func(serial uint16, acked bool) {
		if o.Pulls != nil && in.RequestID != "" {
			o.Pulls.Add(pull.Pull{
				ID: in.RequestID, Ident: ident, Channel: in.Channel, From: in.From,
				Serial: serial, Acked: acked,
			})
		}
	}
	forget := func() {
		if o.Pulls != nil && in.RequestID != "" {
			o.Pulls.Forget(in.RequestID)
		}
	}
	remember(0, false)

	msg, err := o.Server.Ask(ctx, ident, jt808.MsgFTPUpload, p.AppendBody(nil))
	if err != nil {
		forget()
		fail(w, ident, err)
		return
	}

	// The acknowledgement carries the serial of the message it answers — ours — and a
	// later 0x1206 will carry the same one. That is the only thread between the order and
	// its outcome, so it is what the pull is remembered by.
	var ack jt808.GeneralReply
	if err := ack.Decode(msg.Body); err == nil && ack.Result != jt808.ResultOK {
		forget()
		refuse(w, http.StatusBadGateway, refusal{
			Error: fmt.Sprintf("camera refused the upload: result %d", ack.Result),
			Code:  CodeRefused,
			Ident: ident,
		})
		return
	}

	stream := pick(in.Stream == "main", "main", "sub")
	remember(ack.Serial, true)
	write(w, http.StatusOK, map[string]any{
		"ident":   ident,
		"command": jt808.MsgFTPUpload.String(),
		"seq":     ack.Serial,
		"path":    path,
		"stream":  stream,
	})
}

// uploadWhen turns the platform's word into the links 0x9206 lets the camera upload over,
// a bit each. "now" sets all three, as a camera on the road has only the mobile network
// and one not allowed it accepts the order and never sends the file. "wifi", and the older
// "link" and "parked", hold the upload until the camera reaches a WiFi or wired network,
// so no mobile data is spent; the standard has no way to say parked, and a depot's
// network is the nearest thing to it.
func uploadWhen(when string) uint8 {
	switch when {
	case "wifi", "link", "parked":
		return jt808.UploadOverWiFi | jt808.UploadOverLAN
	default:
		return jt808.UploadOverWiFi | jt808.UploadOverLAN | jt808.UploadOverCellular
	}
}

// attachments asks again for an alarm's files: the camera kept them, the first try failed.
func (o Options) attachments(w http.ResponseWriter, r *http.Request) {
	var in struct {
		AlarmNo    string `json:"alarmNo"`
		TerminalID string `json:"terminalId"`
		Time       string `json:"time"`
		Serial     int    `json:"serial"`
		Count      int    `json:"count"`
	}
	if !read(w, r, &in) ||
		!fits(w, "alarmNo", len(in.AlarmNo), alarmNoLen) || !fits(w, "terminalId", len(in.TerminalID), alarmTerminalLen) ||
		!fits(w, "serial", in.Serial, maxByte) || !fits(w, "count", in.Count, maxByte) {
		return
	}
	at, err := time.Parse(time.DateTime, in.Time)
	if err != nil {
		refuse(w, http.StatusBadRequest, refusal{
			Error: "time must be YYYY-MM-DD hh:mm:ss in the device's zone",
			Code:  CodeInvalid,
		})
		return
	}
	if !clockYearFits(at) {
		refuse(w, http.StatusBadRequest, refusal{Error: "time must be in the years 2000 to 2099", Code: CodeInvalid})
		return
	}
	p := jsatl.Request{
		Host:    o.AttachHost,
		TCPPort: uint16(o.AttachPort),
		Sign: jsatl.Sign{
			Terminal: terminal(in.TerminalID),
			Time:     clock(at, time.UTC),
			Serial:   uint8(in.Serial),
			Count:    uint8(in.Count),
		},
		AlarmID: in.AlarmNo,
	}
	send(w, o, r, jt808.MsgAlarmUpload, p.AppendBody(nil))
}

// alarmNoLen and alarmTerminalLen are the widths 0x9208 gives the alarm number and its terminal.
const (
	alarmNoLen       = 32
	alarmTerminalLen = 7
)

// terminal pads the seven-byte terminal id of a 苏标 alarm number.
func terminal(s string) [alarmTerminalLen]byte {
	var out [alarmTerminalLen]byte
	copy(out[:], s)
	return out
}

// keys names what a caller could have written instead, sorted so the message reads the
// same every time it is seen.
func keys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func pick[T any](yes bool, a, b T) T {
	if yes {
		return a
	}
	return b
}

// talk opens the intercom. The camera treats speech as a stream like any other, so it
// goes to the same media server as video does; only the data type changes.
func (o Options) talk(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Channel int  `json:"channel"`
		Listen  bool `json:"listen"`
		Stop    bool `json:"stop"`
	}
	if !read(w, r, &in) || !fits(w, "channel", in.Channel, maxByte) {
		return
	}
	if in.Stop {
		p := jt808.LiveControl{Channel: uint8(in.Channel), Command: jt808.CloseTalk}
		send(w, o, r, jt808.MsgLiveControl, p.AppendBody(nil))
		return
	}
	if o.pullHasChannel(w, r.PathValue("ident"), in.Channel) {
		return
	}
	p := jt808.LiveVideo{
		Host:    o.MediaHost,
		TCPPort: uint16(o.MediaTCP),
		UDPPort: uint16(o.MediaUDP),
		Channel: uint8(in.Channel),
		// Listening is one-way on purpose: the cab is not told the office is there.
		Data: pick(in.Listen, jt808.ListenIn, jt808.TwoWayTalk),
	}
	send(w, o, r, jt808.MsgLiveVideo, p.AppendBody(nil))
}

// photo takes a still. It is the cheap check: no media server, no stream, one JPEG
// that arrives over the same socket as everything else.
func (o Options) photo(w http.ResponseWriter, r *http.Request) {
	in := struct {
		Channel    int `json:"channel"`
		Shots      int `json:"shots"`
		IntervalS  int `json:"intervalSeconds"`
		Resolution int `json:"resolution"`
		Quality    int `json:"quality"`
		Save       int `json:"save"`
	}{Shots: 1, Resolution: int(jt808.Res640x480), Quality: 5}
	if !read(w, r, &in) ||
		!fits(w, "channel", in.Channel, maxByte) || !fits(w, "shots", in.Shots, maxWord) ||
		!fits(w, "intervalSeconds", in.IntervalS, maxWord) || !fits(w, "resolution", in.Resolution, maxByte) ||
		!fits(w, "quality", in.Quality, maxByte) || !fits(w, "save", in.Save, maxByte) {
		return
	}
	p := jt808.CameraShoot{
		Channel:    uint8(in.Channel),
		Shots:      uint16(in.Shots),
		IntervalS:  uint16(in.IntervalS),
		Save:       uint8(in.Save),
		Resolution: uint8(in.Resolution),
		Quality:    uint8(in.Quality),
	}
	send(w, o, r, jt808.MsgCameraShoot, p.AppendBody(nil), jt808.MsgShootReply)
}

// setParams writes terminal settings. Widths come from the caller because they come
// from the standard's table, not from the value: 30 is a different setting as a byte.
func (o Options) setParams(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Params []struct {
			ID    uint32  `json:"id"`
			Byte  *uint8  `json:"byte,omitempty"`
			Word  *uint16 `json:"word,omitempty"`
			DWord *uint32 `json:"dword,omitempty"`
			Text  *string `json:"text,omitempty"`
		} `json:"params"`
	}
	if !read(w, r, &in) {
		return
	}
	var p jt808.SetParameters
	for _, item := range in.Params {
		switch {
		case item.Byte != nil:
			p.Params = append(p.Params, jt808.ByteParam(item.ID, *item.Byte))
		case item.Word != nil:
			p.Params = append(p.Params, jt808.WordParam(item.ID, *item.Word))
		case item.DWord != nil:
			p.Params = append(p.Params, jt808.DWordParam(item.ID, *item.DWord))
		case item.Text != nil:
			if !fits(w, "text", len(*item.Text), maxByte) {
				return
			}
			p.Params = append(p.Params, jt808.StringParam(item.ID, *item.Text))
		}
	}
	if len(p.Params) == 0 {
		refuse(w, http.StatusBadRequest, refusal{
			Error: "each parameter needs one of byte, word, dword or text: the width is the setting's",
			Code:  CodeInvalid,
		})
		return
	}
	send(w, o, r, jt808.MsgSetParams, p.AppendBody(nil))
}

// queryParams reads them back. An empty list asks for everything, which is what a
// support call starts with; a list of ids is what a screen refreshes.
func (o Options) queryParams(w http.ResponseWriter, r *http.Request) {
	var in struct {
		IDs []uint32 `json:"ids"`
	}
	if r.ContentLength > 0 && !read(w, r, &in) {
		return
	}
	if len(in.IDs) == 0 {
		send(w, o, r, jt808.MsgQueryParams, nil, jt808.MsgParameterList)
		return
	}
	p := jt808.QuerySomeParameters{IDs: in.IDs}
	send(w, o, r, jt808.MsgQuerySomeParams, p.AppendBody(nil), jt808.MsgParameterList)
}

// reach asks the camera for its heartbeat interval, once: an answer proves the camera's own
// software is listening right now, where an open session proves only the modem. It answers
// 200 whatever the camera did, because silence is the finding and not a fault of the call.
func (o Options) reach(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), o.CommandWait)
	defer cancel()
	ident := r.PathValue("ident")
	protocol := ""
	for _, d := range o.Server.Sessions().Devices() {
		if d.Ident == ident {
			protocol = d.Protocol
			break
		}
	}
	if protocol == "" {
		write(w, http.StatusOK, map[string]any{"state": "not_connected"})
		return
	}
	if protocol != "jt808" {
		o.reachOther(w, ctx, ident, protocol)
		return
	}
	ask := jt808.QuerySomeParameters{IDs: []uint32{jt808.ParamHeartbeat}}
	start := time.Now()
	msg, err := o.Server.Ask(ctx, ident, jt808.MsgQuerySomeParams, ask.AppendBody(nil), jt808.MsgParameterList)
	switch {
	case errors.Is(err, ingest.ErrNotConnected):
		write(w, http.StatusOK, map[string]any{"state": "not_connected"})
		return
	case err != nil:
		write(w, http.StatusOK, map[string]any{"state": "silent"})
		return
	}
	out := map[string]any{"state": "answered", "rttMs": time.Since(start).Milliseconds()}
	var list jt808.ParameterList
	if msg.Header.ID == jt808.MsgParameterList && list.Decode(msg.Body) == nil {
		for _, p := range list.Params {
			if n, ok := number(p.Value); ok && p.ID == jt808.ParamHeartbeat {
				out["heartbeatSeconds"] = n
			}
		}
	}
	write(w, http.StatusOK, out)
}

// reachOther asks each protocol's own application-level question, since 0x8106 is
// JT/T 808 only. A connected modem is not proof that the camera software is listening.
func (o Options) reachOther(w http.ResponseWriter, ctx context.Context, ident, protocol string) {
	var (
		rtt  int
		err  error
		miss error
	)
	switch protocol {
	case "n9m":
		miss = n9mlink.ErrNotConnected
		if o.N9MCard == nil {
			err = miss
		} else {
			rtt, err = o.N9MCard.Reach(ctx, ident)
		}
	case "howen":
		miss = howenlink.ErrNotConnected
		if o.HowenReach == nil {
			err = miss
		} else {
			rtt, err = o.HowenReach.Reach(ctx, ident)
		}
	case "teltonika":
		miss = device.ErrNotConnected
		props, _ := json.Marshal(map[string]string{"text": "getinfo"})
		var ans device.Answer
		ans, err = o.Devices.Do(ctx, ident, device.Command{Name: "custom", Properties: props})
		rtt = ans.RttMs
	default:
		write(w, http.StatusOK, map[string]any{"state": "silent"})
		return
	}
	if errors.Is(err, miss) {
		write(w, http.StatusOK, map[string]any{"state": "not_connected"})
		return
	}
	if err != nil {
		write(w, http.StatusOK, map[string]any{"state": "silent"})
		return
	}
	write(w, http.StatusOK, map[string]any{"state": "answered", "rttMs": rtt})
}

// controlActions are the terminal-wide commands, named the way a button is labelled.
// Formatting the card is not here because the standard has no such command.
var controlActions = map[string]uint8{
	"upgrade":  jt808.ControlUpgrade,
	"connect":  jt808.ControlConnect,
	"shutdown": jt808.ControlShutdown,
	"reboot":   jt808.ControlReset,
	"factory":  jt808.ControlFactory,
	"offline":  jt808.ControlCloseGPRS,
	"radioOff": jt808.ControlCloseAll,
}

func (o Options) control(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action   string `json:"action"`
		Argument string `json:"argument"`
	}
	if !read(w, r, &in) {
		return
	}
	command, ok := controlActions[in.Action]
	if !ok {
		refuse(w, http.StatusBadRequest, refusal{Error: "unknown action", Code: CodeInvalid, Allowed: keys(controlActions)})
		return
	}
	p := jt808.Control{Command: command, Argument: in.Argument}
	send(w, o, r, jt808.MsgControl, p.AppendBody(nil))
}

// message puts words in the cab: on the terminal's screen, through its speaker, or both.
// The text goes out as the caller sent it; a device that wants GBK needs a caller that
// speaks GBK, because this gateway carries no encoding tables.
func (o Options) message(w http.ResponseWriter, r *http.Request) {
	in := struct {
		Text    string `json:"text"`
		Urgent  bool   `json:"urgent"`
		Display bool   `json:"display"`
		Speak   bool   `json:"speak"`
	}{Display: true}
	if !read(w, r, &in) {
		return
	}
	if in.Text == "" {
		refuse(w, http.StatusBadRequest, refusal{Error: "text is required", Code: CodeInvalid})
		return
	}
	var flags uint8
	for _, f := range []struct {
		on  bool
		bit uint8
	}{{in.Urgent, jt808.TextUrgent}, {in.Display, jt808.TextDisplay}, {in.Speak, jt808.TextSpeak}} {
		if f.on {
			flags |= f.bit
		}
	}
	p := jt808.TextMessage{
		Flags: flags, Kind: 1, Text: []byte(in.Text),
		Version: o.Server.Version(r.PathValue("ident")),
	}
	send(w, o, r, jt808.MsgTextMessage, p.AppendBody(nil))
}

// ptzCommands map a verb to the message that carries it. They share a body, so the
// difference between turning a camera and wiping it is which id it is sent under.
var ptzCommands = map[string]jt808.MsgID{
	"rotate": jt808.MsgPTZRotate,
	"focus":  jt808.MsgPTZFocus,
	"iris":   jt808.MsgPTZIris,
	"wiper":  jt808.MsgPTZWiper,
	"lamp":   jt808.MsgPTZLamp,
	"zoom":   jt808.MsgPTZZoom,
}

var ptzDirections = map[string]uint8{
	"stop":  jt808.PTZStop,
	"up":    jt808.PTZUp,
	"down":  jt808.PTZDown,
	"left":  jt808.PTZLeft,
	"right": jt808.PTZRight,
	"in":    jt808.PTZIncrease,
	"out":   jt808.PTZDecrease,
	"on":    jt808.PTZOn,
	"off":   jt808.PTZOff,
}

func (o Options) ptz(w http.ResponseWriter, r *http.Request) {
	in := struct {
		Command   string `json:"command"`
		Channel   int    `json:"channel"`
		Direction string `json:"direction"`
		Speed     int    `json:"speed"`
	}{Speed: 128}
	if !read(w, r, &in) || !fits(w, "channel", in.Channel, maxByte) || !fits(w, "speed", in.Speed, maxByte) {
		return
	}
	id, ok := ptzCommands[in.Command]
	if !ok {
		refuse(w, http.StatusBadRequest, refusal{Error: "unknown command", Code: CodeInvalid, Allowed: keys(ptzCommands)})
		return
	}
	action, ok := ptzDirections[in.Direction]
	if !ok {
		refuse(w, http.StatusBadRequest, refusal{Error: "unknown direction", Code: CodeInvalid, Allowed: keys(ptzDirections)})
		return
	}
	p := jt808.PTZ{Command: id, Channel: uint8(in.Channel), Action: action, Speed: uint8(in.Speed)}
	send(w, o, r, id, p.AppendBody(nil))
}
