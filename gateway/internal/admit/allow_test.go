// The allowlist is the only thing between an open port and anyone's device number, so it is tested.
// Including the two ways it must fail safe: an empty list is open and says so, an unreadable file is not.
package admit

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestEmptyListIsOpen(t *testing.T) {
	a := &Allowlist{}
	if !a.Open() {
		t.Fatal("nothing configured should read as open, so the caller can warn about it")
	}
	if !a.Allows("869951030000001") {
		t.Fatal("an open list accepts every camera")
	}
}

func TestFixedList(t *testing.T) {
	a := &Allowlist{Fixed: []string{"869951030000001", " 869951030000002 "}}
	if a.Open() {
		t.Fatal("a configured list is not open")
	}
	for _, ident := range []string{"869951030000001", "869951030000002"} {
		if !a.Allows(ident) {
			t.Fatalf("%s was named and should be allowed", ident)
		}
	}
	if a.Allows("869951030000003") {
		t.Fatal("a number nobody named must not be allowed")
	}
}

func TestFileAndReload(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cameras.txt")
	write := func(body string) {
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("# the vans\n869951030000001\n\n  869951030000002  # spare\n")

	a := &Allowlist{Path: path, Fixed: []string{"869951030000009"}}
	if !a.Allows("869951030000001") || !a.Allows("869951030000002") {
		t.Fatal("both numbers in the file should be allowed, comments and spacing aside")
	}
	if !a.Allows("869951030000009") {
		t.Fatal("the fixed list applies alongside the file")
	}
	if a.Allows("869951030000003") {
		t.Fatal("a number in neither must be refused")
	}

	// Fitting a camera on a Friday must not need a deploy: the file is re-read periodically.
	write("869951030000003\n")
	a.checked = time.Time{}
	if !a.Allows("869951030000003") {
		t.Fatal("a number added to the file should be picked up")
	}
	if a.Allows("869951030000001") {
		t.Fatal("a number removed from the file should stop being allowed")
	}
}

func TestARewriteWithTheSameModTimeIsSeen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cameras.txt")
	if err := os.WriteFile(path, []byte("869951030000001\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	a := &Allowlist{Path: path}
	if !a.Allows("869951030000001") {
		t.Fatal("the listed number should be allowed")
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}

	// A rewrite inside the same mtime tick: the removed number must still be refused on
	// the next refresh, since the throttle and not the mtime bounds the re-reads.
	if err := os.WriteFile(path, []byte("869951030000002\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	after, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if !after.ModTime().Equal(info.ModTime()) {
		t.Fatalf("the test could not force a same-tick rewrite: mtime moved to %s", after.ModTime())
	}

	a.checked = time.Time{}
	if a.Allows("869951030000001") {
		t.Fatal("a number removed in a same-tick rewrite was never dropped")
	}
	if !a.Allows("869951030000002") {
		t.Fatal("a number added in a same-tick rewrite was never picked up")
	}
}

func TestUnreadableFileDoesNotOpenTheDoor(t *testing.T) {
	a := &Allowlist{Path: filepath.Join(t.TempDir(), "missing.txt"), Fixed: []string{"869951030000001"}}
	if a.Open() {
		t.Fatal("a configured path is a configured list, readable or not")
	}
	if !a.Allows("869951030000001") {
		t.Fatal("the fixed list still applies when the file cannot be read")
	}
	if a.Allows("869951030000002") {
		t.Fatal("a missing file must not be read as permission for everyone")
	}
}

func TestPaddedNumbersMatchTheWire(t *testing.T) {
	// jt808.Phone hands the gateway "2080229926"; a person types the label, "002080229926".
	a := &Allowlist{Fixed: []string{"002080229926"}}
	if !a.Allows("2080229926") {
		t.Fatal("a zero-padded entry must match the unpadded number the wire decodes to")
	}
}

func TestN9MSerialKeepsLeadingZeroes(t *testing.T) {
	a := &Allowlist{Fixed: []string{"123456", "00D204C553", "n9m:0000654321"}}
	if a.AllowsN9M("0000123456") || a.AllowsN9M("D204C553") || a.Allows("654321") {
		t.Fatal("terminal padding must not create a serial or expose a scoped serial as a terminal")
	}
	if !a.AllowsN9M("00D204C553") || !a.AllowsN9M("0000654321") {
		t.Fatal("both legacy and scoped serials must match exactly")
	}
	a.RefusedN9M("0000123456", "recorder", time.Now())
	if got := a.Knocking(); len(got) != 1 || got[0].Ident != "0000123456" {
		t.Fatalf("an allowed terminal hid a refused recorder: %+v", got)
	}
}

func TestKnockingListsOnlyTheStillRefused(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cameras.txt")
	if err := os.WriteFile(path, []byte("111111\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	a := &Allowlist{Path: path}
	t0 := time.Date(2026, 11, 30, 18, 40, 0, 0, time.UTC)
	a.Refused("2081107352", "82.139.21.230:1", t0)
	a.Refused("2081107352", "82.139.21.230:2", t0.Add(time.Second))
	a.Refused("999999", "1.2.3.4:1", t0.Add(2*time.Second))

	got := a.Knocking()
	if len(got) != 2 || got[0].Ident != "999999" {
		t.Fatalf("want two knocks, newest first, got %+v", got)
	}
	if k := got[1]; k.Attempts != 2 || k.Addr != "82.139.21.230:2" || !k.FirstSeen.Equal(t0) {
		t.Fatalf("attempts, last address and first time must accumulate, got %+v", k)
	}

	// Added in the console: it stops being a knock without anyone clearing it.
	if err := os.WriteFile(path, []byte("2081107352\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	later := time.Now().Add(time.Hour)
	if err := os.Chtimes(path, later, later); err != nil {
		t.Fatal(err)
	}
	a.checked = time.Time{}
	if got := a.Knocking(); len(got) != 1 || got[0].Ident != "999999" {
		t.Fatalf("an added camera must drop out of the knocking list, got %+v", got)
	}
}

func TestKnockingIsBounded(t *testing.T) {
	a := &Allowlist{Fixed: []string{"1"}}
	t0 := time.Now()
	for i := 0; i < maxKnocks+50; i++ {
		a.Refused(fmt.Sprintf("%d", 100000+i), "x", t0.Add(time.Duration(i)*time.Second))
	}
	if n := len(a.Knocking()); n != maxKnocks {
		t.Fatalf("an open port must not grow this list without limit: %d", n)
	}
}

// returns runs f and reports whether it came back in time.
func returns(f func()) bool {
	done := make(chan struct{})
	go func() { f(); close(done) }()
	select {
	case <-done:
		return true
	case <-time.After(time.Second):
		return false
	}
}

// Every message of every camera asks, so a fresh answer is read under a shared lock: readers
// do not queue behind each other.
func TestAFreshAnswerNeedsOnlyTheSharedLock(t *testing.T) {
	a := &Allowlist{Fixed: []string{"1001"}}
	if !a.Allows("1001") {
		t.Fatal("the fixed number should be allowed")
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	if !returns(func() { _ = a.Allows("1001") }) {
		t.Fatal("a fresh answer waited for a lock another reader was holding")
	}
}

// While one caller is looking at the file, the rest answer from the list as it stands.
func TestACallerDoesNotWaitForAnotherCallersReload(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cameras.txt")
	if err := os.WriteFile(path, []byte("1001\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	a := &Allowlist{Path: path}
	if !a.Allows("1001") {
		t.Fatal("the number in the file should be allowed")
	}
	a.mu.Lock()
	a.checked = time.Time{}
	a.mu.Unlock()

	a.reload.Lock()
	defer a.reload.Unlock()
	var ok bool
	if !returns(func() { ok = a.Allows("1001") }) {
		t.Fatal("a stale list made the caller wait for the reload in progress")
	}
	if !ok {
		t.Fatal("the list as it stood should still answer")
	}
}

func TestTheListIsSafeToAskWhileTheFileChanges(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cameras.txt")
	write := func(body string, n int) {
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Error(err)
		}
		at := time.Now().Add(time.Duration(n) * time.Minute)
		_ = os.Chtimes(path, at, at)
	}
	write("1001\n", 0)
	a := &Allowlist{Path: path}

	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 300 {
				a.Allows("1001")
				a.mu.Lock()
				a.checked = time.Time{}
				a.mu.Unlock()
			}
		}()
	}
	for n := 1; n <= 20; n++ {
		write(fmt.Sprintf("1001\n20%02d\n", n), n)
	}
	wg.Wait()

	a.mu.Lock()
	a.checked = time.Time{}
	a.mu.Unlock()
	if !a.Allows("2020") {
		t.Fatal("the last version of the file was never picked up")
	}
}

func TestPaddedWireNumberMatchesAnUnpaddedListEntry(t *testing.T) {
	// Howen sends its device number as text and a recorder may pad it as its label reads.
	a := &Allowlist{Fixed: []string{"2080229926"}}
	if !a.Allows("002080229926") {
		t.Fatal("a zero-padded number off the wire did not match the list entry")
	}
}
