// Knows the zone each camera's clock runs in, so every time it sends becomes UTC and every time
// sent to it is in its own clock. A JT/T 808 time carries no zone and the standard fixes it at
// GMT+8, but a camera runs on whatever its installer set. Only a zone the camera states itself
// is used (BSJ's 0x0131), never one worked out from traffic: a camera that states nothing is
// read in the caller's default.
package clock

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	// Every zone in use is a whole number of quarter hours from UTC.
	step = 15 * time.Minute
	// UTC-12 to UTC+14 are the zones that exist.
	minOffset = -12 * time.Hour
	maxOffset = 14 * time.Hour
)

// Book holds the zone each camera declared. A nil Book knows nothing, and every camera is in
// the default.
type Book struct {
	path string
	mu   sync.Mutex
	cams map[string]time.Duration
}

// entry is one camera in the file, seconds east of UTC. A file from the build that learned zones
// from traffic holds a bare number, a "learned" or a "pinned" key per camera; none is read,
// as none was stated by the camera.
type entry struct {
	Declared *int `json:"declared,omitempty"`
}

// Open reads the zones kept at path, so a restart does not send every camera back to the
// default until it declares again. An empty path keeps nothing on disk.
func Open(path string) (*Book, error) {
	b := &Book{path: path, cams: map[string]time.Duration{}}
	if path == "" {
		return b, nil
	}
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return b, nil
	}
	if err != nil {
		return nil, err
	}
	var saved map[string]json.RawMessage
	if err := json.Unmarshal(data, &saved); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	for ident, raw := range saved {
		var e entry
		if json.Unmarshal(raw, &e) != nil || e.Declared == nil {
			continue
		}
		if d := time.Duration(*e.Declared) * time.Second; valid(d) {
			b.cams[ident] = d
		}
	}
	return b, nil
}

// Loc is the zone ident's clock runs in, or def until the camera has declared one.
func (b *Book) Loc(ident string, def *time.Location) *time.Location {
	if offset, ok := b.Offset(ident); ok {
		return zone(offset)
	}
	return def
}

// Offset is what Loc answers for: false until the camera has declared a zone.
func (b *Book) Offset(ident string) (time.Duration, bool) {
	if b == nil {
		return 0, false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	offset, ok := b.cams[ident]
	return offset, ok
}

// Declare records the zone the camera says its clock runs in.
func (b *Book) Declare(ident string, offset time.Duration) {
	if b == nil || !valid(offset) {
		return
	}
	b.mu.Lock()
	was, had := b.cams[ident]
	if had && was == offset {
		b.mu.Unlock()
		return
	}
	b.cams[ident] = offset
	// Saved under the lock: it happens once per change, and two saves cannot then land out of order.
	err := b.save()
	b.mu.Unlock()

	if err != nil {
		slog.Warn("camera clocks not saved", slog.String("path", b.path), slog.Any("err", err))
	}
	attrs := []any{slog.String("ident", ident), slog.String("offset", zone(offset).String())}
	if had {
		attrs = append(attrs, slog.String("was", zone(was).String()))
	}
	slog.Info("camera clock declared", attrs...)
}

// save writes beside the file and renames, so a crash mid-write leaves the last good copy.
func (b *Book) save() error {
	if b.path == "" {
		return nil
	}
	out := make(map[string]entry, len(b.cams))
	for ident, d := range b.cams {
		s := int(d / time.Second)
		out[ident] = entry{Declared: &s}
	}
	data, err := json.Marshal(out)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(b.path), 0o755); err != nil {
		return err
	}
	tmp := b.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, b.path)
}

func valid(offset time.Duration) bool {
	return offset%step == 0 && offset >= minOffset && offset <= maxOffset
}

func zone(offset time.Duration) *time.Location {
	sign, d := "+", offset
	if d < 0 {
		sign, d = "-", -d
	}
	name := fmt.Sprintf("UTC%s%02d:%02d", sign, int(d/time.Hour), int(d%time.Hour/time.Minute))
	return time.FixedZone(name, int(offset/time.Second))
}
