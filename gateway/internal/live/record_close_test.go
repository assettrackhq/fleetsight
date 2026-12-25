package live_test

import (
	"net"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
	"github.com/assettrackhq/routly/gateway/internal/live"
)

func slowRecorder(t *testing.T) (ffmpeg, marker string) {
	t.Helper()
	dir := t.TempDir()
	marker = filepath.Join(dir, "closed")
	ffmpeg = filepath.Join(dir, "ffmpeg")
	script := "#!/bin/sh\n" +
		"for a in \"$@\"; do last=\"$a\"; done\n" +
		"case \"$last\" in\n" +
		"*.mp4)\n" +
		"  cat > \"$last\"\n" +
		"  touch \"" + marker + "\"\n" +
		"  sleep 1\n" +
		"  ;;\n" +
		"*)\n" +
		"  echo \"$@\" > \"$(dirname \"$last\")/args\"\n" +
		"  cat > \"$(dirname \"$last\")/fed.h264\"\n" +
		"  touch \"$last\"\n" +
		"  ;;\n" +
		"esac\n"
	execstub.Write(t, ffmpeg, script)
	return ffmpeg, marker
}

// A recording stopped by a button as the server closes is still handed over before Close returns.
func TestCloseWaitsForARecordingStoppedAtTheSameTime(t *testing.T) {
	t.Parallel()
	ffmpeg, marker := slowRecorder(t)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var handed atomic.Bool
	dir := t.TempDir()
	srv := live.New(live.Options{
		Dir: dir, FFmpeg: ffmpeg, Linger: time.Millisecond,
		Ident:    func(sim string) string { return "8699" + sim },
		Recorded: func(live.Recording) { handed.Store(true) },
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() {
		_ = srv.Close()
		waitGone(t, filepath.Join(dir, camera, "1"))
	})

	conn, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	push(t, conn, stream.FrameI, 1, "start")
	flushStream(t, srv, conn, 2)
	if _, err := srv.Record(camera, 1, true); err != nil {
		t.Fatalf("record: %v", err)
	}
	push(t, conn, stream.FrameI, 1002, "second")
	flushStream(t, srv, conn, 1003)

	stopped := make(chan error, 1)
	go func() {
		_, err := srv.Record(camera, 1, false)
		stopped <- err
	}()
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(marker); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the recorder never saw the end of its input")
		}
		time.Sleep(10 * time.Millisecond)
	}

	_ = srv.Close()
	if !handed.Load() {
		t.Fatal("Close returned before the recording stopped alongside it was handed over")
	}
	if err := <-stopped; err != nil {
		t.Fatalf("stop: %v", err)
	}
}
