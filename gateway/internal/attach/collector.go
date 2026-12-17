// One upload session: learn the alarm from the file list, publish each file as it lands.
// A clip is published when it is whole, and a partial one when the camera gives up — both are evidence.
package attach

import (
	"bytes"
	"log/slog"
	"strings"
	"time"

	"github.com/assettrackhq/jt808/attach"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
)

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
	if !ok || len(f.Data) == 0 || nothingArrived(f) || c.done[f.Name] {
		return
	}

	at := c.at
	if at.IsZero() {
		at = s.opts.Now()
	}
	kind, channel := media.Classify(f.Name, u.Ident)
	status := "ready"
	if !f.Complete() {
		status = "failed"
	}
	m, err := s.opts.Files.Keep(contract.Media{
		Key:       u.Ident + ":" + f.Name,
		Ident:     u.Ident,
		AlarmNo:   c.alarmNo,
		Kind:      kind,
		Channel:   channel,
		StartedAt: at,
		// The upload carries no duration. Reading it out of the container is a job
		// for the media worker, not for the socket that received the bytes.
		Status:     status,
		StorageKey: media.Key(u.Ident, at, f.Name),
		FileName:   f.Name,
	}, bytes.NewReader(f.Data))
	if err != nil {
		slog.Error("storing attachment",
			slog.String("ident", u.Ident), slog.String("file", f.Name), slog.Any("err", err))
		return
	}
	c.done[f.Name] = true
	slog.Info("attachment stored",
		slog.String("ident", u.Ident), slog.String("key", m.StorageKey),
		slog.Int64("bytes", m.SizeBytes), slog.String("status", status))
}

// nothingArrived tells a file that was only declared: its buffer is the declared size, all zeros.
func nothingArrived(f *attach.File) bool {
	missing := f.Missing()
	return len(missing) == 1 && missing[0].Offset == 0 && missing[0].Length == f.Size
}
