package live

import (
	"errors"
	"os"
	"os/exec"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// A process that stops reading must not hold the frame path for longer than feedWait.
func TestAWriteToAProcessThatStoppedReadingGivesUp(t *testing.T) {
	t.Parallel()
	cmd := exec.Command("sleep", "60")
	in, err := startFed(cmd, &tail{}, new(atomic.Uint64))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = in.Close()
		_ = reap(cmd, 0)
	})
	frame := make([]byte, 1<<20)
	start := time.Now()
	_, err = in.Write(frame)
	if !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("want a deadline error, got %v", err)
	}
	if took := time.Since(start); took > feedWait+2*time.Second {
		t.Fatalf("the write held on for %s", took)
	}
}

func TestTheTailKeepsOnlyTheEnd(t *testing.T) {
	t.Parallel()
	var said tail
	line := strings.Repeat("x", 100) + "\n"
	for range 1000 {
		_, _ = said.Write([]byte(line))
	}
	_, _ = said.Write([]byte("the last word"))
	if len(said.buf) > tailBytes {
		t.Fatalf("the tail grew to %d bytes", len(said.buf))
	}
	if !strings.HasSuffix(said.String(), "the last word") {
		t.Fatalf("the end was lost: %q", said.String()[len(said.String())-20:])
	}
	_, _ = said.Write([]byte(strings.Repeat("y", 2*tailBytes)))
	if len(said.buf) != tailBytes {
		t.Fatalf("one long write kept %d bytes", len(said.buf))
	}
}

func TestAKilledProcessIsReportedAsKilled(t *testing.T) {
	t.Parallel()
	cmd := exec.Command("sleep", "60")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	if err := reap(cmd, 10*time.Millisecond); err == nil || !strings.Contains(err.Error(), "killed") {
		t.Fatalf("want the kill reported, got %v", err)
	}
}
