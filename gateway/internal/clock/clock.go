// Knows the zone each camera's clock runs in, so every time it sends becomes UTC and every time
// sent to it is in its own clock. A JT/T 808 time carries no zone and the standard fixes it at
// GMT+8, but a camera runs on whatever its installer set, and firmwares differ in what they do
// with it. Only a zone that is known for certain is used, never one worked out from traffic:
//   - pinned, set by a person from the camera's own configuration;
//   - declared, what the camera states about its clock (BSJ's 0x0131).
//
// A pin outranks a declaration. Until either is known the caller's default zone stands.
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

// Source says where a camera's zone came from.
type Source string

const (
	Pinned   Source = "pinned"
	Declared Source = "declared"
)

// Book holds each camera's zone. A nil Book knows nothing, and every camera is in the default.
type Book struct {
	path string
	mu   sync.Mutex
	cams map[string]*cam
	// Changed hears each change of a camera's zone, outside the lock. It is how the platform
	// learns a camera's clock; nil tells nobody.
	Changed func(ident string, offset time.Duration, source Source)
}

type cam struct {
	pinned, declared *time.Duration
}

func (c *cam) effective() (time.Duration, Source, bool) {
	switch {
	case c.pinned != nil:
		return *c.pinned, Pinned, true
	case c.declared != nil:
		return *c.declared, Declared, true
	}
	return 0, "", false
}

// entry is one camera in the file, seconds east of UTC. A file from the build that learned zones
// from traffic holds a bare number or a "learned" key per camera; neither is read, as neither
// was ever certain.
type entry struct {
	Pinned   *int `json:"pinned,omitempty"`
	Declared *int `json:"declared,omitempty"`
}

// Open reads the zones kept at path, so a restart does not send every camera back to the
// default until it has reported a few times. An empty path keeps nothing on disk.
func Open(path string) (*Book, error) {
	b := &Book{path: path, cams: map[string]*cam{}}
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
		var bare int
		if json.Unmarshal(raw, &bare) == nil {
			continue
		}
		var e entry
		if err := json.Unmarshal(raw, &e); err != nil {
			return nil, fmt.Errorf("%s: camera %s: %w", path, ident, err)
		}
		if e != (entry{}) {
			b.cams[ident] = &cam{pinned: dur(e.Pinned), declared: dur(e.Declared)}
		}
	}
	return b, nil
}

// Loc is the zone ident's clock runs in, or def until one is known.
func (b *Book) Loc(ident string, def *time.Location) *time.Location {
	if offset, _, ok := b.State(ident); ok {
		return zone(offset)
	}
	return def
}

// Offset is what Loc answers for: false until a zone is known.
func (b *Book) Offset(ident string) (time.Duration, bool) {
	offset, _, ok := b.State(ident)
	return offset, ok
}

// State is the camera's zone, where it came from, and whether there is one.
func (b *Book) State(ident string) (time.Duration, Source, bool) {
	if b == nil {
		return 0, "", false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if c := b.cams[ident]; c != nil {
		return c.effective()
	}
	return 0, "", false
}

// Pin sets a camera's zone by hand, from its configuration; a declaration no longer moves it. A
// nil offset releases the camera to what it declares, or the default.
func (b *Book) Pin(ident string, offset *time.Duration) error {
	if offset != nil && !valid(*offset) {
		return fmt.Errorf("an offset is a whole number of quarter hours from -12h to +14h, not %v", *offset)
	}
	b.change(ident, func(c *cam) { c.pinned = copyOf(offset) })
	return nil
}

// Declare records the zone the camera says its clock runs in. A person's pin outranks it.
func (b *Book) Declare(ident string, offset time.Duration) {
	if b == nil || !valid(offset) {
		return
	}
	b.change(ident, func(c *cam) { c.declared = &offset })
}

// change applies edit to a camera and, when its zone or the source of it moved, saves the book
// and tells Changed. Saving under the lock keeps two saves from landing out of order; it
// happens once per change, not per report.
func (b *Book) change(ident string, edit func(*cam)) {
	b.mu.Lock()
	c := b.cams[ident]
	if c == nil {
		c = &cam{}
		b.cams[ident] = c
	}
	before := c.snapshot()
	was, wasFrom, had := c.effective()
	edit(c)
	now, from, has := c.effective()
	var err error
	if c.snapshot() != before {
		err = b.save()
	}
	b.mu.Unlock()

	if err != nil {
		slog.Warn("camera clocks not saved", slog.String("path", b.path), slog.Any("err", err))
	}
	if !has || (had && was == now && wasFrom == from) {
		return
	}
	attrs := []any{slog.String("ident", ident), slog.String("offset", zone(now).String()),
		slog.String("source", string(from))}
	if had {
		attrs = append(attrs, slog.String("was", zone(was).String()), slog.String("wasSource", string(wasFrom)))
	}
	slog.Info("camera clock", attrs...)
	if b.Changed != nil {
		b.Changed(ident, now, from)
	}
}

// snapshot is the part of a camera that is kept, comparable to tell whether it changed.
func (c *cam) snapshot() [2]string {
	s := func(d *time.Duration) string {
		if d == nil {
			return "-"
		}
		return d.String()
	}
	return [2]string{s(c.pinned), s(c.declared)}
}

// save writes beside the file and renames, so a crash mid-write leaves the last good copy.
func (b *Book) save() error {
	if b.path == "" {
		return nil
	}
	out := make(map[string]entry, len(b.cams))
	for ident, c := range b.cams {
		if e := (entry{Pinned: secs(c.pinned), Declared: secs(c.declared)}); e != (entry{}) {
			out[ident] = e
		}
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

func dur(sec *int) *time.Duration {
	if sec == nil {
		return nil
	}
	d := time.Duration(*sec) * time.Second
	return &d
}

func secs(d *time.Duration) *int {
	if d == nil {
		return nil
	}
	s := int(*d / time.Second)
	return &s
}

func copyOf(d *time.Duration) *time.Duration {
	if d == nil {
		return nil
	}
	v := *d
	return &v
}

func zone(offset time.Duration) *time.Location {
	sign, d := "+", offset
	if d < 0 {
		sign, d = "-", -d
	}
	name := fmt.Sprintf("UTC%s%02d:%02d", sign, int(d/time.Hour), int(d%time.Hour/time.Minute))
	return time.FixedZone(name, int(offset/time.Second))
}
