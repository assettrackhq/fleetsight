// What a finished recording means: a file in the store and a clip row on the platform.
// The server above knows frames and processes; only this knows the recording is evidence.
package live

import (
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/contract"
	"github.com/assettrackhq/routly/gateway/internal/media"
)

// Collector puts a recording where clips live and tells the platform about it.
type Collector struct {
	// Files has no Meter: the stream the recording was made of is counted already.
	Files media.Keeper
	Log   *slog.Logger
}

// Keep is wired into Options.Recorded. The local file is scratch — tmpfs, ideally — so it
// is removed once the store has the bytes: keeping both is paying twice for the same clip.
func (c Collector) Keep(r Recording) {
	log := c.Log
	if log == nil {
		log = slog.Default()
	}
	f, err := os.Open(r.Path)
	if err != nil {
		log.Error("live recording", slog.String("file", r.Path), slog.Any("err", err))
		return
	}
	name := filepath.Base(r.Path)
	channel := r.Channel
	m := contract.Media{
		// One session, one clip: the same recording redelivered lands on the same row, and two
		// begun in the same second, on one channel or on two, are two rows.
		UTC:        r.UTC,
		Key:        "live:" + r.Ident + ":" + strconv.Itoa(channel) + ":" + r.StartedAt.UTC().Format(time.RFC3339Nano),
		Ident:      r.Ident,
		Kind:       "live_record",
		Channel:    &channel,
		StartedAt:  r.StartedAt.UTC(),
		DurationMs: r.DurationMs(),
		StorageKey: media.Key(r.Ident, r.StartedAt, name),
		FileName:   name,
		FilmedAt:   filmedAt(r.FootageAt),
	}
	if r.RequestID != "" {
		// A card pull: the clip is filed at the time it was filmed, not when it was played back.
		// Its start is resolved through its request, so it never carries the UTC mark.
		// One request keeps its ID across parts. Each recording's own high-resolution
		// start distinguishes the parts; redelivering one part repeats its key.
		m.Key = "pull:" + r.RequestID + ":" + strconv.Itoa(channel) + ":" + r.StartedAt.UTC().Format(time.RFC3339Nano)
		m.Kind = "clip"
		m.StartedAt = r.FootageFrom.UTC()
		if m.StartedAt.IsZero() {
			// A caller-built recording predates the origin anchor. Its requested
			// time is the same as its footage time, with no split to resolve.
			m.StartedAt = r.FootageAt.UTC()
		}
		m.FilmedAt = filmedAt(r.FootageAt)
		m.RequestID = r.RequestID
		m.UTC = false
	}
	m, err = c.Files.Keep(m, f)
	_ = f.Close()
	if err != nil {
		// The file stays where it is: a failed upload is worth a retry by hand, and a
		// deleted recording of an incident is not worth a tidy directory.
		log.Error("live recording not stored", slog.String("file", r.Path), slog.Any("err", err))
		return
	}
	_ = os.Remove(r.Path)
	log.Info("live recording kept",
		slog.String("camera", r.Ident), slog.Int("channel", channel), slog.String("request", r.RequestID),
		slog.String("key", m.StorageKey), slog.Int64("bytes", m.SizeBytes))
}

// filmedAt is the footage's own moment on a recording made of a card, absent on a live one.
func filmedAt(at time.Time) *time.Time {
	if at.IsZero() {
		return nil
	}
	return &at
}
