package api

import (
	"context"
	"net/http"
	"time"

	"github.com/assettrackhq/jt808"
)

// frame is one picture off the card at a moment. The cameras have no command for that: a
// playback of the one second from that moment is ordered, its first key frame kept, and the
// playback stopped, so the camera sends little more than the one frame.
func (o Options) frame(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Channel int       `json:"channel"`
		At      time.Time `json:"at"`
	}
	if !read(w, r, &in) || !fits(w, "channel", in.Channel, maxByte) {
		return
	}
	if in.At.IsZero() {
		refuse(w, http.StatusBadRequest, refusal{Error: "at is required", Code: CodeInvalid})
		return
	}
	if !clockYearFits(in.At) {
		refuse(w, http.StatusBadRequest, refusal{Error: "at must be in the years 2000 to 2099", Code: CodeInvalid})
		return
	}
	if o.Live == nil {
		refuse(w, http.StatusServiceUnavailable, refusal{Error: "no media server in this process", Code: CodeUnavailable})
		return
	}
	ident := r.PathValue("ident")
	n9m := o.Server.Sessions().Has("n9m", ident)
	if n9m && (in.Channel < 1 || in.Channel > 31) {
		refuse(w, http.StatusBadRequest, refusal{Error: "channel must be between 1 and 31 for an N9M recorder", Code: CodeInvalid})
		return
	}
	if n9m && o.N9MCard != nil && o.N9MCard.Busy(ident, in.Channel) {
		refuse(w, http.StatusConflict, refusal{Error: "live or playback is running on this channel", Code: CodeBusy, Ident: ident})
		return
	}
	if o.pullHasChannel(w, ident, in.Channel) {
		return
	}
	if _, busy := o.framing.LoadOrStore(ident, struct{}{}); busy {
		refuse(w, http.StatusTooManyRequests, refusal{Error: "a still is already coming from this camera", Code: CodeBusy, Ident: ident})
		return
	}
	defer o.framing.Delete(ident)

	got, cancel := o.Live.Grab(ident, in.Channel)
	defer cancel()
	if n9m {
		if o.N9MCard == nil {
			refuse(w, http.StatusServiceUnavailable, refusal{Error: "no N9M listener in this process", Code: CodeUnavailable})
			return
		}
		ctxPlay, cancelPlay := context.WithTimeout(r.Context(), o.cardWait(in.At, in.At.Add(time.Second)))
		_, err := o.N9MCard.PlaybackStream(ctxPlay, ident, in.Channel, in.At, in.At.Add(time.Second), "main")
		cancelPlay()
		if err != nil {
			n9mLiveFail(w, ident, err)
			return
		}
		stop := func() {
			go func() {
				ctx, cancel := context.WithTimeout(context.Background(), o.CommandWait)
				defer cancel()
				_ = o.N9MCard.StopPlayback(ctx, ident, in.Channel)
			}()
		}
		ctx, done := context.WithTimeout(r.Context(), o.FrameWait)
		defer done()
		select {
		case f := <-got:
			stop()
			picture, err := o.Live.JPEG(ctx, f)
			if err != nil {
				refuse(w, http.StatusBadGateway, refusal{Error: err.Error(), Code: CodeFailed, Ident: ident})
				return
			}
			w.Header().Set("Content-Type", "image/jpeg")
			_, _ = w.Write(picture)
		case <-ctx.Done():
			stop()
			refuse(w, http.StatusNotFound, refusal{Error: "no picture came for that moment", Code: CodeNotFound, Ident: ident})
		}
		return
	}
	p := jt808.Playback{
		Host:    o.MediaHost,
		TCPPort: uint16(o.MediaTCP),
		UDPPort: uint16(o.MediaUDP),
		Channel: uint8(in.Channel),
		From:    clock(in.At, o.locOf(r)),
		// A window of no length sends nothing; one second carries the key frame that opens it.
		To: clock(in.At.Add(time.Second), o.locOf(r)),
	}
	msg, err := askAgain(r.Context(), o, ident, jt808.MsgPlayback, p.AppendBody(nil))
	if err != nil {
		fail(w, ident, err)
		return
	}
	if refused(w, ident, jt808.MsgPlayback, msg) {
		return
	}

	stop := func() {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), tryWait)
			defer cancel()
			_, _ = o.Server.Ask(ctx, ident, jt808.MsgPlaybackControl, playbackStop(in.Channel))
		}()
	}
	ctx, done := context.WithTimeout(r.Context(), o.FrameWait)
	defer done()
	select {
	case f := <-got:
		stop()
		picture, err := o.Live.JPEG(ctx, f)
		if err != nil {
			refuse(w, http.StatusBadGateway, refusal{Error: err.Error(), Code: CodeFailed, Ident: ident})
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write(picture)
	case <-ctx.Done():
		stop()
		// The card holds nothing then, or the camera never dialled: either way no picture.
		refuse(w, http.StatusNotFound, refusal{Error: "no picture came for that moment", Code: CodeNotFound, Ident: ident})
	}
}

// stopPlayback ends a playback a viewer started off the card, as 0x9102 ends a live one.
func (o Options) stopPlayback(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Channel int `json:"channel"`
	}
	if !read(w, r, &in) || !fits(w, "channel", in.Channel, maxByte) {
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
	if o.Live != nil {
		o.Live.PlayingCard(ident, in.Channel, false)
	}
	if n9m {
		if o.N9MCard == nil {
			refuse(w, http.StatusServiceUnavailable, refusal{Error: "no N9M listener in this process", Code: CodeUnavailable})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), o.CommandWait)
		err := o.N9MCard.StopPlayback(ctx, ident, in.Channel)
		cancel()
		if err != nil {
			n9mLiveFail(w, ident, err)
			return
		}
		write(w, http.StatusOK, map[string]any{"ident": ident, "command": "CONTROLREMOTEPLAYBACK"})
		return
	}
	send(w, o, r, jt808.MsgPlaybackControl, playbackStop(in.Channel))
}

func playbackStop(channel int) []byte {
	p := jt808.PlaybackControl{Channel: uint8(channel), Command: jt808.PlaybackStop}
	return p.AppendBody(nil)
}
