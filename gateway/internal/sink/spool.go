// Where a batch waits when the platform is not answering: a file per batch, oldest replayed first.
// A gateway that loses a morning of driving because the backend was restarted is not a gateway.
package sink

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"sync/atomic"
	"time"
)

// ext is what a finished spool file is called. A batch is written under .tmp and renamed,
// so a crash halfway through a write leaves nothing that replay would try to send.
const ext = ".batch.json"

// rejectedExt marks a batch the platform refused for good (a 4xx that retrying cannot
// change). It is kept for a person to look at, is never replayed, counts toward the cap
// and is the first thing the cap drops.
const rejectedExt = ext + ".rejected"

type spool struct {
	dir string
	max int64

	mu  sync.Mutex
	seq uint64
	now func() time.Time

	// size is the bytes of every file the spool holds, set-aside batches included, and count
	// the batches waiting for replay. Both are kept as files come and go so that waiting()
	// and the cap check never list the directory; recount rebuilds them from the disk after
	// anything the counters cannot follow. Changes happen under mu, reads need no lock.
	size  atomic.Int64
	count atomic.Int64
}

// openSpool prepares the directory. A zero cap means the gateway was told not to keep
// anything on disk, and every call on the nil spool that comes back does nothing.
func openSpool(dir string, max int64, now func() time.Time) (*spool, error) {
	if dir == "" || max <= 0 {
		return nil, nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("spool %s: %w", dir, err)
	}
	if now == nil {
		now = time.Now
	}
	// A crash between write and rename leaves a .tmp that nothing else would ever count.
	orphans, _ := filepath.Glob(filepath.Join(dir, "*"+ext+".tmp"))
	for _, f := range orphans {
		_ = os.Remove(f)
	}
	sp := &spool{dir: dir, max: max, now: now}
	sp.recount()
	return sp, nil
}

// recount reads size and count off the disk. Callers hold mu, or own the spool alone.
func (s *spool) recount() {
	var size int64
	for _, name := range append(s.list(".rejected"), s.files()...) {
		if info, err := os.Stat(filepath.Join(s.dir, name)); err == nil {
			size += info.Size()
		}
	}
	s.size.Store(size)
	s.count.Store(int64(len(s.files())))
}

// keep puts one encoded batch on disk. The name sorts by time, so replay is in the order
// the reports were made even after the process that made them is gone.
func (s *spool) keep(body []byte) error { return s.write(body, ext) }

// reject puts a batch the platform will never take aside, under the name replay skips.
func (s *spool) reject(body []byte) error { return s.write(body, rejectedExt) }

func (s *spool) write(body []byte, suffix string) error {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	s.seq++
	name := fmt.Sprintf("%020d-%06d%s", s.now().UTC().UnixNano(), s.seq, suffix)
	final := filepath.Join(s.dir, name)
	tmp := final + ".tmp"
	if err := writeSynced(tmp, body); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, final); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	s.size.Add(int64(len(body)))
	if suffix == ext {
		s.count.Add(1)
	}
	if s.size.Load() > s.max {
		s.prune(name)
	}
	return nil
}

// writeSynced makes the bytes durable before the name that replay looks for exists: a
// rename that survives a power cut over a file that did not would replay an empty batch.
func writeSynced(path string, body []byte) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := f.Write(body); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}

// each hands waiting batches to send, oldest first, and deletes the ones that landed, at
// most limit of them per call (limit <= 0 is no limit); it says whether the limit stopped
// it with batches still waiting. The first failure stops the walk: the platform is still
// down, and hammering it with the rest of the backlog would only make the outage look like
// an attack. A batch send reports as *rejectedError is set aside and the walk goes on.
// The lock covers listing and the bookkeeping after each file, never a send, so a slow
// platform holds up nothing.
func (s *spool) each(limit int, send func(body []byte) error) (more bool) {
	if s == nil {
		return false
	}
	s.mu.Lock()
	names := s.files()
	s.mu.Unlock()

	done := 0
	for _, name := range names {
		if limit > 0 && done >= limit {
			return true
		}
		path := filepath.Join(s.dir, name)
		body, err := os.ReadFile(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			// Unreadable is not "undelivered": leaving it would replay it forever.
			slog.Error("spooled batch unreadable, dropping", slog.String("file", name), slog.Any("err", err))
			s.mu.Lock()
			_ = os.Remove(path)
			s.recount()
			s.mu.Unlock()
			continue
		}
		if err := send(body); err != nil {
			var rej *rejectedError
			if !errors.As(err, &rej) {
				return false
			}
			slog.Error("platform refused a spooled batch for good, set aside",
				slog.String("file", name), slog.Any("err", err))
			s.mu.Lock()
			if err := os.Rename(path, path+".rejected"); err != nil {
				slog.Error("rejected batch could not be set aside, dropping", slog.String("file", name), slog.Any("err", err))
				_ = os.Remove(path)
				s.recount()
			} else {
				s.count.Add(-1)
			}
			s.mu.Unlock()
			done++
			continue
		}
		s.mu.Lock()
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.Error("spooled batch delivered but not removed", slog.String("file", name), slog.Any("err", err))
		} else if err == nil {
			s.size.Add(-int64(len(body)))
			s.count.Add(-1)
		}
		s.mu.Unlock()
		done++
	}
	return false
}

// waiting is how many batches are on disk, for /healthz. A number that only grows is an
// outage nobody has noticed. It takes no lock, so it answers while a batch is being written.
func (s *spool) waiting() int {
	if s == nil {
		return 0
	}
	return int(s.count.Load())
}

// files lists batches waiting for replay, oldest first. Callers hold the lock.
func (s *spool) files() []string { return s.list(".json") }

// list names the directory's files with the given extension, oldest first.
func (s *spool) list(want string) []string {
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return nil
	}
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() && filepath.Ext(e.Name()) == want {
			out = append(out, e.Name())
		}
	}
	sort.Strings(out)
	return out
}

// prune keeps the directory under its cap by dropping the oldest, set-aside batches first.
// Dropping the oldest is the choice the product makes: a day-old position nobody has is
// worth less than the one from a minute ago, and a full disk stops the gateway entirely.
// The file just written (newest) is never dropped, even when it alone is over the cap.
// It lists and stats every file, so write calls it only once the counters say the cap is
// crossed. Callers hold the lock.
func (s *spool) prune(newest string) {
	names := append(s.list(".rejected"), s.files()...)
	var total int64
	sizes := make([]int64, len(names))
	for i, name := range names {
		if info, err := os.Stat(filepath.Join(s.dir, name)); err == nil {
			sizes[i] = info.Size()
			total += info.Size()
		}
	}
	for i := 0; i < len(names) && total > s.max; i++ {
		if names[i] == newest {
			continue
		}
		if err := os.Remove(filepath.Join(s.dir, names[i])); err == nil {
			total -= sizes[i]
			slog.Error("spool is full, dropped the oldest batch", slog.String("file", names[i]))
		}
	}
	s.recount()
}
