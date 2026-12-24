// Package execstub writes the shell scripts tests run in place of ffmpeg.
package execstub

import (
	"os"
	"syscall"
	"testing"
)

// Write puts an executable script at path. The fork lock keeps a parallel test from forking while
// the file is open for writing: its child would hold the descriptor, and running the script would
// fail with ETXTBSY.
func Write(t *testing.T, path, script string) {
	t.Helper()
	syscall.ForkLock.RLock()
	defer syscall.ForkLock.RUnlock()
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
}
