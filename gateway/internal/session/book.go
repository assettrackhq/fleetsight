// Package session is the gateway's record of the devices connected to it now, whatever they
// speak, and the one way a listener tells the platform that a device came, is there, and went.
package session

import (
	"log/slog"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/hangup"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

// Device is what the gateway knows about one connected device. Nothing here is authoritative:
// the platform owns device records, and this is only what the socket knows.
type Device struct {
	Ident    string    `json:"ident"`
	Protocol string    `json:"protocol"`
	Since    time.Time `json:"since"`
	LastSeen time.Time `json:"lastSeen"`
	// Version is what the device said it runs: the JT/T 808 edition, a recorder's firmware.
	Version   string `json:"version,omitempty"`
	Positions int64  `json:"positions"`
	Events    int64  `json:"events"`
}

type entry struct {
	Device
	// owner is the listener's own handle on the connection. A session that closes removes the
	// entry only while it is still its own, because the device may already have reconnected.
	owner any
	// reported is when the platform last heard of this device's traffic.
	reported time.Time
}

// Book is shared by every listener in a gateway, so /v1/devices and /healthz see one fleet.
type Book struct {
	sink *sink.Sink
	// every is the least time between two reports of a device's last traffic; the platform reads
	// a device with no report for longer than the session's idle time as gone.
	every time.Duration
	now   func() time.Time

	mu      sync.Mutex
	devices map[string]*entry
}

func New(s *sink.Sink, activityReport time.Duration, now func() time.Time) *Book {
	if now == nil {
		now = time.Now
	}
	return &Book{sink: s, every: activityReport, now: now, devices: map[string]*entry{}}
}

// Devices is a copy of who is connected now, in ident order.
func (b *Book) Devices() []Device {
	b.mu.Lock()
	out := make([]Device, 0, len(b.devices))
	for _, e := range b.devices {
		out = append(out, e.Device)
	}
	b.mu.Unlock()
	sort.Slice(out, func(i, j int) bool { return out[i].Ident < out[j].Ident })
	return out
}

// Has says whether ident is connected now over protocol, without copying the book.
func (b *Book) Has(protocol, ident string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	e, ok := b.devices[ident]
	return ok && e.Protocol == protocol
}

// ForSIM matches the twelve digits a JT/T 1078 media header carries to a connected 808
// camera. The header has six BCD bytes and a fifteen-digit ident does not fit in them, so
// what arrives is the tail of one. With no match the digits are the ident.
func (b *Book) ForSIM(sim string) string {
	b.mu.Lock()
	found, matches := sim, 0
	for ident, e := range b.devices {
		if e.Protocol != "jt808" {
			continue
		}
		if ident == sim {
			b.mu.Unlock()
			return ident
		}
		if strings.HasSuffix(ident, sim) {
			found = ident
			matches++
		}
	}
	b.mu.Unlock()
	// Two idents ending in the same twelve digits would put two cabs in one playlist. It
	// cannot be resolved from the media channel, so it is said out loud.
	if matches > 1 {
		slog.Error("two cameras share the last twelve digits of their ident",
			slog.String("digits", sim), slog.Int("cameras", matches))
	}
	return found
}

// Len is how many devices are connected, without copying them.
func (b *Book) Len() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.devices)
}

// Door is one listener's way into the book: it names the protocol, and knows whether the
// listener itself is shutting down, which is not a device going offline.
type Door struct {
	book     *Book
	protocol string
	closing  func() bool
}

func (b *Book) Door(protocol string, closing func() bool) *Door {
	return &Door{book: b, protocol: protocol, closing: closing}
}

// Opened makes owner the device's session and tells the platform it is online. h carries what
// the listener learnt at the door, such as the number of video channels; its Ident, At, Online
// and LastActiveAt are set here. It returns the session owner replaces, if any.
func (d *Door) Opened(owner any, ident, addr, version string, h contract.Health) (replaced any) {
	now := d.book.now()
	online := true
	h.Ident, h.At, h.Online, h.LastActiveAt = ident, now, &online, &now
	d.book.mu.Lock()
	if old, ok := d.book.devices[ident]; ok {
		replaced = old.owner
		if old.Protocol != d.protocol {
			// The platform keys a device by its ident alone, so two devices sharing one cannot be
			// told apart anywhere; the newer connection wins and it is said out loud.
			slog.Error("two devices share an ident", slog.String("ident", ident),
				slog.String("was", old.Protocol), slog.String("now", d.protocol))
		}
	}
	d.book.devices[ident] = &entry{
		Device:   Device{Ident: ident, Protocol: d.protocol, Since: now, LastSeen: now, Version: version},
		owner:    owner,
		reported: now,
	}
	// The report is queued under the lock, so a close of this ident queues its offline either
	// wholly before this online or after it, never between the record and the report.
	d.book.sink.Health(h)
	d.book.mu.Unlock()

	d.book.sink.Log(contract.LogEntry{Ident: ident, At: now, Event: "session.opened", Detail: addr, Protocol: d.protocol})
	slog.Info("device online", slog.String("ident", ident), slog.String("protocol", d.protocol), slog.String("addr", addr))
	return replaced
}

// Active records that owner's device sent something, heartbeats included, and tells the
// platform at most once per activity report, so a device talking all day is one report a minute.
func (d *Door) Active(owner any, ident string) {
	d.book.mu.Lock()
	e, ok := d.book.devices[ident]
	if !ok || e.owner != owner {
		d.book.mu.Unlock()
		return
	}
	now := d.book.now()
	e.LastSeen = now
	due := now.Sub(e.reported) >= d.book.every
	if due {
		e.reported = now
		// Queued under the lock like Opened and Closed, so an offline report cannot slip in
		// front of this activity report.
		d.book.sink.Health(contract.Health{Ident: ident, At: now, LastActiveAt: &now})
	}
	d.book.mu.Unlock()
}

// Count adds what owner's device sent. A message still in flight from a session that closed or
// was replaced is not the current session's, and must not bring a gone device back.
func (d *Door) Count(owner any, ident string, positions, events int) {
	d.book.mu.Lock()
	defer d.book.mu.Unlock()
	if e, ok := d.book.devices[ident]; ok && e.owner == owner {
		e.Positions += int64(positions)
		e.Events += int64(events)
	}
}

// Replaced closes a session the listener already knows a newer one has taken over: its
// Online=true has gone out, so nothing is reported offline.
func (d *Door) Replaced(ident string) {
	d.Note(contract.LogEntry{Ident: ident, Event: "session.closed", Reason: "replaced"})
}

// Closed ends owner's session and tells the platform why. The decision whether the device is
// gone is taken under the book's lock, so a reconnect that opened in between is not reported
// offline.
func (d *Door) Closed(owner any, ident string, err error) {
	d.book.mu.Lock()
	e, ok := d.book.devices[ident]
	if ok && e.owner != owner {
		d.book.mu.Unlock()
		d.Replaced(ident)
		return
	}
	// The listener's Close waits for this handler before the sink is stopped, so the entry
	// still goes out. The device is still in its vehicle, and says so when the gateway is back.
	if d.closing() {
		delete(d.book.devices, ident)
		d.book.mu.Unlock()
		d.Note(contract.LogEntry{Ident: ident, Event: "session.closed", Reason: "gateway_restart"})
		return
	}
	reason, detail := hangup.Reason(err)
	d.Note(contract.LogEntry{Ident: ident, Event: "session.closed", Reason: reason, Detail: detail})
	if !ok {
		// Closed twice: the first close has said everything there is to say.
		d.book.mu.Unlock()
		return
	}
	delete(d.book.devices, ident)
	offline := false
	d.book.sink.Health(contract.Health{Ident: ident, At: d.book.now(), Online: &offline})
	d.book.mu.Unlock()
	slog.Info("device offline", slog.String("ident", ident), slog.String("protocol", d.protocol), slog.Any("err", err))
}

// Note puts one entry in the device's log, stamped now.
func (d *Door) Note(e contract.LogEntry) {
	e.At = d.book.now()
	d.book.sink.Log(e)
}
