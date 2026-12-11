// What a finished recording means: a file in the store and a clip row on the platform.
// The server above knows frames and processes; only this knows the recording is evidence.
package live

import (
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
)

// Publisher is the sink, narrowed to the one thing this needs from it.
type Publisher interface {
	Media(contract.Media)
}

// Collector puts a recording where clips live and tells the platform about it.
type Collector struct {
	Store media.Store
	Sink  Publisher
	Log   *slog.Logger
}

// Keep is wired into Options.Recorded. The local file is scratch — tmpfs, ideally — so it
// is removed once the store has the bytes: keeping both is paying twice for the same clip.
func (c Collector) Keep(r Recording) {
	log := c.Log
	if log == nil {
		log = slog.Default()
	}
	if c.Store == nil {
		log.Error("a live recording was made and there is no store to put it in", slog.String("file", r.Path))
		return
	}

	f, err := os.Open(r.Path)
	if err != nil {
		log.Error("live recording", slog.String("file", r.Path), slog.Any("err", err))
		return
	}
	name := filepath.Base(r.Path)
	key := media.Key(r.Ident, r.StartedAt, name)
	size, err := c.Store.PutStream(key, f)
	_ = f.Close()
	if err != nil {
		// The file stays where it is: a failed upload is worth a retry by hand, and a
		// deleted recording of an incident is not worth a tidy directory.
		log.Error("live recording not stored", slog.String("file", r.Path), slog.Any("err", err))
		return
	}
	_ = os.Remove(r.Path)

	if c.Sink == nil {
		return
	}
	channel := r.Channel
	if r.RequestID != "" {
		// A card pull: the clip is filed at the time it was filmed, not when it was played back.
		c.Sink.Media(contract.Media{
			Key:         "pull:" + r.RequestID + ":" + strconv.Itoa(channel),
			Ident:       r.Ident,
			Kind:        "clip",
			Channel:     &channel,
			StartedAt:   r.FootageAt.UTC(),
			DurationMs:  r.DurationMs(),
			SizeBytes:   size,
			Status:      "ready",
			StorageKey:  key,
			ContentType: "video/mp4",
			FileName:    name,
			RequestID:   r.RequestID,
		})
		log.Info("card pull kept", slog.String("camera", r.Ident), slog.Int("channel", channel),
			slog.String("request", r.RequestID), slog.Int64("bytes", size))
		return
	}
	c.Sink.Media(contract.Media{
		// One session, one clip: the same recording redelivered lands on the same row, and two
		// channels recorded in the same second are two rows.
		Key:         "live:" + r.Ident + ":" + strconv.Itoa(channel) + ":" + r.StartedAt.UTC().Format(time.RFC3339),
		Ident:       r.Ident,
		Kind:        "live_record",
		Channel:     &channel,
		StartedAt:   r.StartedAt.UTC(),
		DurationMs:  r.DurationMs(),
		SizeBytes:   size,
		Status:      "ready",
		StorageKey:  key,
		ContentType: "video/mp4",
		FileName:    name,
		FilmedAt:    filmedAt(r.FootageAt),
	})
	log.Info("live recording kept",
		slog.String("camera", r.Ident), slog.Int("channel", channel),
		slog.String("key", key), slog.Int64("bytes", size))
}

// filmedAt is the footage's own moment on a recording made of a card, absent on a live one.
func filmedAt(at time.Time) *time.Time {
	if at.IsZero() {
		return nil
	}
	return &at
}
