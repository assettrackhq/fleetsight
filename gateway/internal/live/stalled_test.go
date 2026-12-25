package live_test

import (
	"bytes"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
	"github.com/assettrackhq/routly/gateway/internal/live"
)

type safeLog struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *safeLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *safeLog) contains(s string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Contains(l.buf.String(), s)
}

func (l *safeLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

func waitLog(t *testing.T, logs *safeLog, want string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if logs.contains(want) {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("log never said %q:\n%s", want, logs.String())
}

// stalledFFmpeg writes a stub that reads nothing from its input until the marker appears,
// then drains the pipe to EOF so the test can see it was closed.
func stalledFFmpeg(t *testing.T) (ffmpeg, marker, drained string) {
	t.Helper()
	dir := t.TempDir()
	marker = filepath.Join(dir, "marker")
	drained = filepath.Join(dir, "drained")
	ffmpeg = filepath.Join(dir, "ffmpeg")
	script := "#!/bin/sh\n" +
		"while [ ! -f \"" + marker + "\" ]; do sleep 0.01; done\n" +
		"cat > /dev/null\n" +
		"touch \"" + drained + "\"\n"
	execstub.Write(t, ffmpeg, script)
	return ffmpeg, marker, drained
}

// A sink that stops draining must not stop the protocol reader: queued frames up to the
// bound wait for it, past that they are dropped and logged, and stop still closes the pipe.
func TestAStalledSinkDoesNotBlockTheReaderOrStop(t *testing.T) {
	t.Parallel()
	ffmpeg, marker, drained := stalledFFmpeg(t)
	var logs safeLog
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	srv := live.New(live.Options{
		Dir: dir, FFmpeg: ffmpeg, Linger: time.Millisecond,
		Logger: slog.New(slog.NewTextHandler(&logs, nil)),
		Ident:  func(sim string) string { return "8699" + sim },
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() {
		_ = srv.Close()
		waitGone(t, filepath.Join(dir, "8699951030000001", "1"))
	})

	conn, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()

	// Fifty frames within the camera's first second start the ffmpeg stub.
	for seq := 1; seq <= 50; seq++ {
		kind := stream.FrameP
		if seq == 1 {
			kind = stream.FrameI
		}
		if _, err := conn.Write(frame(kind, 1, uint16(seq), "key")); err != nil {
			t.Fatal(err)
		}
	}
	waitLog(t, &logs, "live stream open")

	// A message is capped at 16 bits, so frames are just under 64 KiB: two of them fill
	// the pipe and the pump's next write blocks while the reader goes on.
	payload := make([]byte, 60<<10)
	for seq := 0; seq < 300; seq++ {
		p := stream.Packet{
			Seq: uint16(100 + seq), SIM: stream.Number("951030000001"), Channel: 1, Type: stream.FrameP,
			Subpacket: stream.Atomic, Timestamp: uint64(100 + seq), PT: stream.CodecH264, Payload: payload,
		}
		if seq == 0 {
			_ = conn.SetWriteDeadline(time.Now().Add(3 * time.Second))
		}
		if _, err := conn.Write(p.AppendTo(nil)); err != nil {
			t.Fatalf("protocol reader stopped reading after %d frames: %v", seq, err)
		}
	}
	waitLog(t, &logs, "dropping frames")

	// Stop while the sink is stalled. Once the marker lets the stub drain, a script whose
	// pipe was never closed would wait for the kill instead of exiting at EOF.
	closed := make(chan error, 1)
	started := time.Now()
	go func() { closed <- srv.Close() }()
	time.Sleep(1500 * time.Millisecond)
	if err := os.WriteFile(marker, []byte("go"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case <-closed:
		if took := time.Since(started); took > 3*time.Second {
			t.Fatalf("Close waited %s on a stalled sink", took)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Close did not finish with a stalled sink")
	}
	if _, err := os.Stat(drained); err != nil {
		t.Fatalf("the pipe was not closed on stop: %v", err)
	}
}
