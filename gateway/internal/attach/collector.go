// One upload session: learn the alarm from the file list, publish each file as it lands.
// A clip is published when it is whole, and a partial one when the camera gives up — both are evidence.
package attach

import (
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/assettrackhq/jt808/attach"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
)

// standardNameFields is how many underscore-separated fields the T/JSATL12 file name has:
// terminal, channel, alarm type, serial, alarm number.
const standardNameFields = 5

// maxChannel is past any camera on the market and short of a number that came out of a date.
const maxChannel = 63

// session is what the gateway remembers for the length of one upload.
type session struct {
	alarmNo string
	at      time.Time
	// done guards against announcing a file twice: one is published when it completes
	// and the rest when the session ends.
	done map[string]bool
}

func (s *Server) started(u *attach.Upload) {
	// The library gives OnStart no way to hang up. A refused upload keeps no session, which
	// publish reads as "not ours", so its bytes are received and then discarded.
	if s.opts.Allows != nil && !s.opts.Allows(u.Ident) {
		slog.Warn("attachment upload refused, the device number is not allowed",
			slog.String("ident", u.Ident), slog.Int("files", len(u.Declared)))
		return
	}
	alarmNo := strings.TrimSpace(u.AlarmID)
	if alarmNo == "" {
		alarmNo = u.Sign.No()
	}
	u.Data = &session{alarmNo: alarmNo, at: u.Sign.Time.In(s.opts.Clocks.Loc(u.Ident, s.opts.Loc)).UTC(), done: map[string]bool{}}

	slog.Info("attachment upload started",
		slog.String("ident", u.Ident), slog.String("alarm", alarmNo),
		slog.Int("files", len(u.Declared)))
}

// stored publishes one whole file, which happens while the connection is still open.
func (s *Server) stored(u *attach.Upload, f *attach.File) { s.publish(u, f) }

// finished publishes whatever never completed. Half a clip of a collision is still
// evidence, and the platform sees the size against what was promised.
func (s *Server) finished(u *attach.Upload, err error) {
	if err != nil {
		slog.Warn("attachment upload ended early",
			slog.String("ident", u.Ident), slog.Any("err", err))
	}
	for _, f := range u.Files() {
		s.publish(u, f)
	}
}

func (s *Server) publish(u *attach.Upload, f *attach.File) {
	c, ok := u.Data.(*session)
	if !ok || len(f.Data) == 0 || c.done[f.Name] {
		return
	}

	at := c.at
	if at.IsZero() {
		at = s.opts.Now()
	}
	// Counted before the store: the bytes crossed the SIM whether or not they are kept.
	s.opts.Meter.Add(u.Ident, int64(len(f.Data)))
	key := media.Key(u.Ident, at, f.Name)
	if err := s.opts.Store.Put(key, f.Data); err != nil {
		slog.Error("storing attachment",
			slog.String("ident", u.Ident), slog.String("file", f.Name), slog.Any("err", err))
		return
	}
	c.done[f.Name] = true

	kind, channel := Classify(f.Name, u.Ident)
	status := "ready"
	if !f.Complete() {
		status = "failed"
	}
	s.opts.Sink.Media(contract.Media{
		Key:       u.Ident + ":" + f.Name,
		Ident:     u.Ident,
		AlarmNo:   c.alarmNo,
		Kind:      kind,
		Channel:   channel,
		StartedAt: at,
		// The upload carries no duration. Reading it out of the container is a job
		// for the media worker, not for the socket that received the bytes.
		DurationMs:  0,
		SizeBytes:   int64(len(f.Data)),
		Status:      status,
		StorageKey:  key,
		ContentType: media.ContentType(f.Name),
		FileName:    f.Name,
	})
	slog.Info("attachment stored",
		slog.String("ident", u.Ident), slog.String("key", key),
		slog.Int("bytes", len(f.Data)), slog.String("status", status))
}

// Classify reads the T/JSATL12 file name: <terminal>_<channel>_<alarmType>_<serial>_<alarmNo>.<ext>.
// The channel is only believed when the first field is this device's own id — that is what
// makes the name the standard's rather than a vendor's. Anything else is stored with no
// channel at all, because a clip filed under the wrong camera is worse than an unfiled one.
func Classify(name, ident string) (string, *int) {
	kind := "snapshot"
	switch media.ContentType(name) {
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
