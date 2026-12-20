// Package admit decides which connections reach a protocol listener: the allowlist of idents and the gate on the socket.
//
// Which devices this gateway will talk to. The port is open to the internet; the platform must not be.
// A list of device numbers, from the environment or from a file that can be added to without a restart.
package admit

import (
	"bufio"
	"log/slog"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

// Allowlist answers whether a device number may connect. Empty means every camera is
// accepted, which is how a bench works and is not how a deployment should: the JT/T 808
// port has to be reachable from any mobile network, so without a list anyone who finds it
// can report positions and alarms under any device number they like.
type Allowlist struct {
	// Path is a file with one device number per line; # starts a comment. Re-read when it
	// changes, so fitting a camera on a Friday does not need a deploy.
	Path string
	// Fixed is what the environment named directly, which is the small deployment.
	Fixed []string

	// mu guards what Allows reads; reload keeps two goroutines from stat-ing the file at once.
	mu      sync.RWMutex
	reload  sync.Mutex
	idents  map[deviceKey]bool
	modTime time.Time
	checked time.Time

	// knocks is who was turned away, so the console can offer to add a camera that is
	// already dialling in instead of making someone type its number off a label.
	knockMu sync.Mutex
	knocks  map[deviceKey]*Knock
}

// Leading zeroes are part of a Streamax serial, not terminal-number padding.
type deviceKey struct {
	ident string
	n9m   bool
}

// Knock is one refused device number: when it first and last tried, how often, from where.
type Knock struct {
	n9m       bool
	Ident     string    `json:"ident"`
	FirstSeen time.Time `json:"firstSeenAt"`
	LastSeen  time.Time `json:"lastSeenAt"`
	Attempts  int       `json:"attempts"`
	Addr      string    `json:"addr"`
}

// maxKnocks bounds memory: the port is open to the internet, and anyone can invent numbers.
const maxKnocks = 200

// Refused records a turned-away camera. At the cap, the longest-quiet entry makes room.
func (a *Allowlist) Refused(ident, addr string, now time.Time) {
	a.refused(deviceKey{ident: ident}, addr, now)
}

func (a *Allowlist) RefusedN9M(ident, addr string, now time.Time) {
	a.refused(deviceKey{ident: ident, n9m: true}, addr, now)
}

func (a *Allowlist) refused(key deviceKey, addr string, now time.Time) {
	a.knockMu.Lock()
	defer a.knockMu.Unlock()
	if a.knocks == nil {
		a.knocks = map[deviceKey]*Knock{}
	}
	k := a.knocks[key]
	if k == nil {
		if len(a.knocks) >= maxKnocks {
			var oldest *Knock
			for _, c := range a.knocks {
				if oldest == nil || c.LastSeen.Before(oldest.LastSeen) {
					oldest = c
				}
			}
			delete(a.knocks, deviceKey{ident: oldest.Ident, n9m: oldest.n9m})
		}
		k = &Knock{Ident: key.ident, n9m: key.n9m, FirstSeen: now}
		a.knocks[key] = k
	}
	k.LastSeen, k.Addr = now, addr
	k.Attempts++
}

// Knocking is every refused number that is still refused, newest first. One that has since
// been added drops out on its own: the list answers "who is waiting", not "who ever was".
func (a *Allowlist) Knocking() []Knock {
	a.knockMu.Lock()
	out := make([]Knock, 0, len(a.knocks))
	for _, k := range a.knocks {
		out = append(out, *k)
	}
	a.knockMu.Unlock()
	kept := out[:0]
	for _, k := range out {
		if !a.allows(deviceKey{ident: k.Ident, n9m: k.n9m}) {
			kept = append(kept, k)
		}
	}
	sort.Slice(kept, func(i, j int) bool { return kept[i].LastSeen.After(kept[j].LastSeen) })
	return kept
}

// Open is true when nothing was configured. The caller says so once, loudly, at boot.
func (a *Allowlist) Open() bool { return a.Path == "" && len(a.Fixed) == 0 }

// Allows is called on every message, so it must be cheap and must not block on a disk that
// is busy. The file is re-read at most once a second, and a read that fails leaves the list
// as it was: a camera must not be locked out because a file was briefly unreadable.
func (a *Allowlist) Allows(ident string) bool {
	return a.allows(deviceKey{ident: ident})
}

func (a *Allowlist) AllowsN9M(ident string) bool {
	return a.allows(deviceKey{ident: ident, n9m: true})
}

func (a *Allowlist) allows(key deviceKey) bool {
	if a.Open() {
		return true
	}
	if !key.n9m {
		key.ident = canonical(key.ident)
	}
	a.mu.RLock()
	fresh := a.idents != nil && time.Since(a.checked) < recheckEvery
	ok := a.idents[key]
	a.mu.RUnlock()
	if fresh {
		return ok
	}
	a.refresh()
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.idents[key]
}

const recheckEvery = time.Second

// refresh looks at the file without holding mu, which the hot path reads under: one caller
// at a time checks, and the others carry on with the list as it stands. Only the first load
// waits, because until then there is no list to answer from.
func (a *Allowlist) refresh() {
	a.mu.RLock()
	loaded := a.idents != nil
	a.mu.RUnlock()
	if loaded {
		if !a.reload.TryLock() {
			return
		}
	} else {
		a.reload.Lock()
	}
	defer a.reload.Unlock()

	a.mu.RLock()
	idents, modTime, checked := a.idents, a.modTime, a.checked
	a.mu.RUnlock()
	now := time.Now()
	if idents != nil && now.Sub(checked) < recheckEvery {
		return
	}

	next, mod := a.read(idents, modTime)

	a.mu.Lock()
	defer a.mu.Unlock()
	a.checked = now
	if next != nil {
		a.idents, a.modTime = next, mod
	}
}

// read returns the list to replace the current one with, or nil to keep it.
func (a *Allowlist) read(current map[deviceKey]bool, modTime time.Time) (map[deviceKey]bool, time.Time) {
	if a.Path == "" {
		if current == nil {
			return listOf(a.Fixed), time.Time{}
		}
		return nil, time.Time{}
	}

	info, err := os.Stat(a.Path)
	if err != nil {
		if current == nil {
			slog.Warn("allowlist file cannot be read: only the fixed list applies",
				slog.String("path", a.Path), slog.Any("err", err))
			return listOf(a.Fixed), time.Time{}
		}
		return nil, time.Time{}
	}
	if current != nil && info.ModTime().Equal(modTime) {
		return nil, time.Time{}
	}

	from, err := readIdents(a.Path)
	if err != nil {
		if current == nil {
			return listOf(a.Fixed), time.Time{}
		}
		return nil, time.Time{}
	}
	next := listOf(append(append([]string{}, a.Fixed...), from...))
	slog.Info("allowlist loaded", slog.String("path", a.Path), slog.Int("entries", len(a.Fixed)+len(from)))
	return next, info.ModTime()
}

func readIdents(path string) ([]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	var out []string
	scan := bufio.NewScanner(f)
	for scan.Scan() {
		line := scan.Text()
		if cut := strings.IndexByte(line, '#'); cut >= 0 {
			line = line[:cut]
		}
		if line = strings.TrimSpace(line); line != "" {
			out = append(out, line)
		}
	}
	return out, scan.Err()
}

func listOf(idents []string) map[deviceKey]bool {
	out := make(map[deviceKey]bool, len(idents))
	for _, ident := range idents {
		trimmed := strings.TrimSpace(ident)
		if trimmed == "" {
			continue
		}
		// Unqualified entries predate protocol scoping and remain shared.
		serial, scoped := strings.CutPrefix(trimmed, "n9m:")
		if serial != "" {
			out[deviceKey{ident: strings.ToUpper(serial), n9m: true}] = true
		}
		if !scoped {
			out[deviceKey{ident: canonical(trimmed)}] = true
		}
	}
	return out
}

// canonical drops the zero padding a terminal number carries on the wire, keeping one digit.
func canonical(ident string) string {
	if t := strings.TrimLeft(ident, "0"); t != "" {
		return t
	}
	return "0"
}
