// Pressing record: one file, started at a key frame, closed and handed over when the button goes off.
// The camera is not asked for anything — the frames are already arriving, and this only keeps them.
package live_test

import (
	"net"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/live"
)

const camera = "8699951030000001"

func recording(t *testing.T, dir, ffmpeg string) (*live.Server, string, chan live.Recording) {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	kept := make(chan live.Recording, 4)
	srv := live.New(live.Options{
		Dir: dir, FFmpeg: ffmpeg,
		Ident:    func(sim string) string { return "8699" + sim },
		Recorded: func(r live.Recording) { kept <- r },
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })
	return srv, l.Addr().String(), kept
}

func push(t *testing.T, conn net.Conn, kind uint8, seq uint16, payload string) {
	t.Helper()
	if _, err := conn.Write(frame(kind, 1, seq, payload)); err != nil {
		t.Fatal(err)
	}
}

// flushStream waits until the connection's reader has handled every packet written before
// it: Grab hands over a key frame on another channel only after the earlier packets' frames
// have been queued on channel 1, so a record order cannot overtake them. The barrier's codec
// is unsupported, so it opens no writer on its own channel.
func flushStream(t *testing.T, srv *live.Server, conn net.Conn, seq uint16) {
	t.Helper()
	const barrierChannel = 3
	key, cancel := srv.Grab(camera, barrierChannel)
	defer cancel()
	p := stream.Packet{
		Seq: seq, SIM: stream.Number("951030000001"), Channel: barrierChannel, Type: stream.FrameI,
		Subpacket: stream.Atomic, Timestamp: uint64(seq), PT: 1, Payload: []byte("barrier"),
	}
	if _, err := conn.Write(p.AppendTo(nil)); err != nil {
		t.Fatal(err)
	}
	select {
	case <-key:
	case <-time.After(5 * time.Second):
		t.Fatal("the stream reader did not reach the barrier frame")
	}
}

func TestRecordingStartsAtAKeyFrameAndIsOneFile(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	srv, addr, kept := recording(t, dir, fakeFFmpeg(t))

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	push(t, conn, stream.FrameI, 1, "live-starts")
	flushStream(t, srv, conn, 2)
	if _, err := srv.Record(camera, 1, true); err != nil {
		t.Fatalf("record: %v", err)
	}
	if !srv.Recording(camera, 1) {
		t.Error("the screen would say it is not recording")
	}

	// A recording that opened on this frame would play as grey blocks.
	push(t, conn, stream.FrameP, 2, "mid-picture")
	push(t, conn, stream.FrameI, 3, "RECORD-FROM-HERE")
	push(t, conn, stream.FrameP, 4, "-and-this")
	flushStream(t, srv, conn, 5)

	rec, err := srv.Record(camera, 1, false)
	if err != nil {
		t.Fatalf("stop: %v", err)
	}
	if rec.Ident != camera || rec.Channel != 1 {
		t.Errorf("recording is of %s channel %d", rec.Ident, rec.Channel)
	}
	if rec.DurationMs() < 0 || rec.EndedAt.Before(rec.StartedAt) {
		t.Errorf("recording ran from %s to %s", rec.StartedAt, rec.EndedAt)
	}
	if srv.Recording(camera, 1) {
		t.Error("still recording after stop")
	}

	written := waitFor(t, filepath.Join(dir, "recordings", "fed.h264"))
	if strings.Contains(written, "mid-picture") {
		t.Errorf("the file opens mid-picture: %q", written)
	}
	if !strings.Contains(written, "RECORD-FROM-HERE") || !strings.Contains(written, "-and-this") {
		t.Errorf("the file is missing what was recorded: %q", written)
	}

	select {
	case got := <-kept:
		if got.Path != rec.Path {
			t.Errorf("handed over %q, recorded %q", got.Path, rec.Path)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("nothing was handed to the collector, so nothing would be stored")
	}
}

// The camera hanging up is the ordinary way a session ends. What was recorded up to that
// point is what the person asked for, and it has to be kept rather than left on disk.
func TestAHangUpStillHandsOverTheRecording(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	srv, addr, kept := recording(t, dir, fakeFFmpeg(t))

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	push(t, conn, stream.FrameI, 1, "live-starts")
	flushStream(t, srv, conn, 2)
	if _, err := srv.Record(camera, 1, true); err != nil {
		t.Fatalf("record: %v", err)
	}
	push(t, conn, stream.FrameI, 2, "KEPT")
	flushStream(t, srv, conn, 3)
	_ = conn.Close()

	select {
	case got := <-kept:
		if got.Ident != camera {
			t.Errorf("handed over a recording of %q", got.Ident)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the session ended and the recording was left on disk")
	}
}

func TestRecordingAChannelNobodyIsWatchingIsRefused(t *testing.T) {
	t.Parallel()
	srv, _, _ := recording(t, t.TempDir(), fakeFFmpeg(t))
	if _, err := srv.Record(camera, 3, true); err == nil {
		t.Fatal("want a refusal rather than an empty file")
	}
	if _, err := srv.Record(camera, 3, false); err == nil {
		t.Fatal("want a refusal when nothing is being recorded")
	}
}

// A record flag on the start command arrives before the camera dials. The intent
// waits, and the first key frame is what starts the recording — one call instead
// of start-then-record and its race.
func TestArmedRecordStartsWhenTheStreamOpens(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	srv, addr, kept := recording(t, dir, fakeFFmpeg(t))

	srv.ArmRecord(camera, 1)
	if !srv.Recording(camera, 1) {
		t.Fatal("an armed channel reads as not recording")
	}

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	push(t, conn, stream.FrameP, 1, "before-the-key-frame")
	push(t, conn, stream.FrameI, 2, "KEPT-FROM-HERE")
	push(t, conn, stream.FrameP, 3, "-and-this")
	flushStream(t, srv, conn, 4)
	_ = conn.Close()

	select {
	case got := <-kept:
		if got.Ident != camera || got.Channel != 1 {
			t.Errorf("handed over a recording of %s channel %d", got.Ident, got.Channel)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the armed intent never started the recording")
	}
	if srv.Recording(camera, 1) {
		t.Error("the intent outlived the stream that consumed it")
	}

	written := waitFor(t, filepath.Join(dir, "recordings", "fed.h264"))
	if strings.Contains(written, "before-the-key-frame") {
		t.Errorf("the file opens mid-picture: %q", written)
	}
	if !strings.Contains(written, "KEPT-FROM-HERE") || !strings.Contains(written, "-and-this") {
		t.Errorf("the file is missing what was recorded: %q", written)
	}
}

// Stopping before the camera dialled drops the intent instead of failing: the
// person changed their mind, and nothing was ever written.
func TestStoppingAnArmedChannelDisarmsIt(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	srv, addr, kept := recording(t, dir, fakeFFmpeg(t))

	srv.ArmRecord(camera, 1)
	if _, err := srv.Record(camera, 1, false); err != nil {
		t.Fatalf("stop of an armed channel: %v", err)
	}
	if srv.Recording(camera, 1) {
		t.Fatal("disarmed and still recording")
	}

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	push(t, conn, stream.FrameI, 1, "NOT-KEPT")
	flushStream(t, srv, conn, 2)
	_ = conn.Close()

	select {
	case got := <-kept:
		t.Fatalf("nothing was asked for, but %q was handed over", got.Path)
	case <-time.After(300 * time.Millisecond):
	}
}

// Close ends the sessions still being recorded, and what the process stops next may be
// what the collector publishes to: the hand-over has to be over by the time Close returns.
func TestCloseWaitsForTheRecordingToBeHandedOver(t *testing.T) {
	t.Parallel()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var handedOver atomic.Bool
	srv := live.New(live.Options{
		Dir: t.TempDir(), FFmpeg: fakeFFmpeg(t),
		Ident: func(sim string) string { return "8699" + sim },
		Recorded: func(live.Recording) {
			time.Sleep(300 * time.Millisecond)
			handedOver.Store(true)
		},
	})
	go func() { _ = srv.Serve(l) }()

	conn, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	push(t, conn, stream.FrameI, 1, "live-starts")
	flushStream(t, srv, conn, 2)
	if _, err := srv.Record(camera, 1, true); err != nil {
		t.Fatalf("record: %v", err)
	}
	push(t, conn, stream.FrameI, 2, "KEPT")
	flushStream(t, srv, conn, 3)

	_ = srv.Close()
	if !handedOver.Load() {
		t.Fatal("Close returned before the recording reached its collector")
	}
}

// A pull's own timer ends that pull and no other: the next pull on the channel has its own
// window, and the old timer firing must not cut it short.
func TestEndPullEndsOnlyItsOwnPull(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	srv, addr, kept := recording(t, dir, fakeFFmpeg(t))

	srv.ArmPull(camera, 1, live.Arm{RequestID: "second"})
	srv.EndPull(camera, 1, "first")
	if !srv.Pulling(camera, 1) {
		t.Fatal("another pull's end dropped the armed pull")
	}

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	push(t, conn, stream.FrameI, 1, "PULL")
	flushStream(t, srv, conn, 2)
	if !srv.Pulling(camera, 1) {
		t.Fatal("the armed pull did not start recording at the first key frame")
	}

	srv.EndPull(camera, 1, "first")
	if !srv.Pulling(camera, 1) {
		t.Fatal("another pull's end stopped the recording")
	}
	srv.EndPull(camera, 1, "")
	if !srv.Pulling(camera, 1) {
		t.Fatal("a pull with no request id ended a pull")
	}

	srv.EndPull(camera, 1, "second")
	if srv.Pulling(camera, 1) {
		t.Fatal("the pull's own end did not stop it")
	}
	select {
	case got := <-kept:
		if got.RequestID != "second" {
			t.Errorf("handed over a recording for %q", got.RequestID)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the finished pull was not handed over")
	}
}
