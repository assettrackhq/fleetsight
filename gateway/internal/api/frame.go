package api

import (
	"context"
	"net/http"
	"time"

	"github.com/assettrackhq/jt808"
)

// frameWait is how long a still may take: the camera dials the media server after the order,
// usually in three seconds, now and then in thirty.
const frameWait = 45 * time.Second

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
		write(w, http.StatusBadRequest, map[string]string{"error": "at is required"})
		return
	}
	if o.Live == nil {
		write(w, http.StatusServiceUnavailable, map[string]any{"error": "no media server in this process"})
		return
	}
	ident := r.PathValue("ident")
	if o.pullHasChannel(w, ident, in.Channel) {
		return
	}
	if _, busy := o.framing.LoadOrStore(ident, struct{}{}); busy {
		write(w, http.StatusTooManyRequests, map[string]string{"error": "a still is already coming from this camera", "ident": ident})
		return
	}
	defer o.framing.Delete(ident)

	got, cancel := o.Live.Grab(ident, in.Channel)
	defer cancel()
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

	ctx, done := context.WithTimeout(r.Context(), frameWait)
	defer done()
	select {
	case f := <-got:
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), tryWait)
			defer cancel()
			_, _ = o.Server.Ask(ctx, ident, jt808.MsgPlaybackControl, playbackStop(in.Channel))
		}()
		picture, err := o.Live.JPEG(ctx, f)
		if err != nil {
			write(w, http.StatusBadGateway, map[string]string{"error": err.Error(), "ident": ident})
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write(picture)
	case <-ctx.Done():
		// The card holds nothing then, or the camera never dialled: either way no picture.
		write(w, http.StatusNotFound, map[string]string{"error": "no picture came for that moment", "ident": ident})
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
	if o.pullHasChannel(w, ident, in.Channel) {
		return
	}
	if o.Live != nil {
		o.Live.PlayingCard(ident, in.Channel, false)
	}
	send(w, o, r, jt808.MsgPlaybackControl, playbackStop(in.Channel))
}

func playbackStop(channel int) []byte {
	p := jt808.PlaybackControl{Channel: uint8(channel), Command: jt808.PlaybackStop}
	return p.AppendBody(nil)
}
