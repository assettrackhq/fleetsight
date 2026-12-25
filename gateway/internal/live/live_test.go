// The media server without ffmpeg: a stub binary stands in for it and keeps what it was fed.
// What matters here is what reaches the encoder — never a picture that starts mid-frame.
package live_test

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/meter"
)

// fakeFFmpeg writes whatever it is fed next to the playlist it was told to produce, so
// a test can read back exactly what the media server decided to send on.
func fakeFFmpeg(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "ffmpeg")
	script := "#!/bin/sh\nfor a in \"$@\"; do last=\"$a\"; done\necho \"$@\" > \"$(dirname \"$last\")/args\"\ncat > \"$(dirname \"$last\")/fed.h264\"\necho fed > \"$last\"\n"
	execstub.Write(t, path, script)
	return path
}

func serve(t *testing.T, dir, ffmpeg string) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := live.New(live.Options{
		Dir: dir, FFmpeg: ffmpeg,
		// The media header carries twelve digits; the platform knows the camera by more.
		Ident: func(sim string) string { return "8699" + sim },
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })
	return l.Addr().String()
}

func frame(kind uint8, channel uint8, seq uint16, payload string) []byte {
	p := stream.Packet{
		Seq: seq, SIM: stream.Number("951030000001"), Channel: channel, Type: kind,
		Subpacket: stream.Atomic, Timestamp: uint64(seq), PT: stream.CodecH264,
		Payload: []byte(payload),
	}
	return p.AppendTo(nil)
}

func waitFor(t *testing.T, path string) string {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if b, err := os.ReadFile(path); err == nil && len(b) > 0 {
			return string(b)
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("nothing arrived at %s", path)
	return ""
}

// waitGone waits for a writer's directory to be removed by its linger cleanup, so
// t.TempDir does not remove the same tree alongside it.
func waitGone(t *testing.T, path string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("still on disk after its linger: %s", path)
}

// A stream that opens on a P frame decodes to grey mush until the next key frame, so
// the encoder is not started until one arrives — and then it starts with it.
func TestTheEncoderIsFedFromTheFirstKeyFrame(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	addr := serve(t, dir, fakeFFmpeg(t))

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range [][]byte{
		frame(stream.FrameP, 1, 1, "before-the-key-frame"),
		frame(stream.FrameI, 1, 2, "KEY"),
		frame(stream.FrameP, 1, 3, "-then-this"),
	} {
		if _, err := conn.Write(b); err != nil {
			t.Fatal(err)
		}
		time.Sleep(20 * time.Millisecond)
	}
	_ = conn.Close()

	fed := waitFor(t, filepath.Join(dir, "8699951030000001", "1", "fed.h264"))
	if strings.Contains(fed, "before-the-key-frame") {
		t.Fatalf("the encoder was fed a picture with no start: %q", fed)
	}
	if !strings.Contains(fed, "KEY") || !strings.Contains(fed, "-then-this") {
		t.Fatalf("the encoder missed part of the stream: %q", fed)
	}
	// Annex-B start codes are added for cameras that leave them off.
	if !strings.HasPrefix(fed, "\x00\x00\x00\x01") {
		t.Fatalf("no start code in front of the first frame: %q", fed[:8])
	}
}

// Channels are separate streams with separate playlists, even on one connection.
func TestEachChannelGetsItsOwnDirectory(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	addr := serve(t, dir, fakeFFmpeg(t))

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	for channel := uint8(1); channel <= 2; channel++ {
		if _, err := conn.Write(frame(stream.FrameI, channel, uint16(channel), fmt.Sprintf("channel-%d", channel))); err != nil {
			t.Fatal(err)
		}
		time.Sleep(20 * time.Millisecond)
	}
	_ = conn.Close()

	for channel := 1; channel <= 2; channel++ {
		fed := waitFor(t, filepath.Join(dir, "8699951030000001", fmt.Sprint(channel), "fed.h264"))
		if !strings.Contains(fed, fmt.Sprintf("channel-%d", channel)) {
			t.Fatalf("channel %d was fed %q", channel, fed)
		}
	}
}

// Sound is not carried: the codecs cameras use need transcoding, and a cab microphone
// is a works-council question. An audio packet must not reach the video encoder.
func TestAudioIsNotCarried(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	addr := serve(t, dir, fakeFFmpeg(t))

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Write(frame(stream.Audio, 1, 1, "cab-conversation")); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	if _, err := conn.Write(frame(stream.FrameI, 1, 2, "picture")); err != nil {
		t.Fatal(err)
	}
	_ = conn.Close()

	fed := waitFor(t, filepath.Join(dir, "8699951030000001", "1", "fed.h264"))
	if strings.Contains(fed, "cab-conversation") {
		t.Fatalf("audio reached the video encoder: %q", fed)
	}
}

// A camera that drops the video socket and redials within the linger keeps its new
// files: the old stream's cleanup must not delete the directory the new one writes to.
func TestARedialKeepsItsFilesWhenTheOldStreamIsCleanedUp(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	streamDir := filepath.Join(dir, "8699951030000001", "1")
	srv := live.New(live.Options{
		Dir: dir, FFmpeg: fakeFFmpeg(t), Linger: 100 * time.Millisecond,
		Ident: func(sim string) string { return "8699" + sim },
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() {
		_ = srv.Close()
		waitGone(t, streamDir)
	})

	first, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := first.Write(frame(stream.FrameI, 1, 1, "first")); err != nil {
		t.Fatal(err)
	}
	fed := filepath.Join(streamDir, "fed.h264")
	// The encoder waits for the camera's first second; a hang-up before it starts it at once.
	_ = first.Close()
	waitFor(t, fed)
	// Wait for the server to drop the closed stream's writer, then redial at once so the
	// replacement exists before the old stream's linger runs out.
	deadline := time.Now().Add(5 * time.Second)
	for srv.Streaming(camera, 1) {
		if time.Now().After(deadline) {
			t.Fatal("the closed stream's writer was not dropped")
		}
		time.Sleep(time.Millisecond)
	}

	second, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	if _, err := second.Write(frame(stream.FrameI, 1, 2, "second")); err != nil {
		t.Fatal(err)
	}
	deadline = time.Now().Add(5 * time.Second)
	for !srv.Streaming(camera, 1) {
		if time.Now().After(deadline) {
			t.Fatal("the redialled stream got no writer")
		}
		time.Sleep(time.Millisecond)
	}
	time.Sleep(400 * time.Millisecond) // well past the first stream's linger
	if _, err := os.Stat(streamDir); err != nil {
		t.Fatalf("the redialled stream's directory was removed: %v", err)
	}
}

// Frames are written at the rate the camera's own clock says, not the rate they arrive at:
// a modem delivers in bursts, and playback from the card comes faster than it was filmed.
func TestTheFrameRateComesFromTheCamerasClock(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	addr := serve(t, dir, fakeFFmpeg(t))

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	// Fifteen frames a second by the camera's stamps, all sent in one burst.
	for i := 0; i < 20; i++ {
		kind := stream.FrameP
		if i%10 == 0 {
			kind = stream.FrameI
		}
		p := stream.Packet{
			Seq: uint16(i), SIM: stream.Number("951030000001"), Channel: 1, Type: kind,
			Subpacket: stream.Atomic, Timestamp: 1_000_000 + uint64(i)*1000/15, PT: stream.CodecH264,
			Payload: []byte("f"),
		}
		if _, err := conn.Write(p.AppendTo(nil)); err != nil {
			t.Fatal(err)
		}
	}
	args := waitFor(t, filepath.Join(dir, "8699951030000001", "1", "args"))
	_ = conn.Close()
	if !strings.Contains(args, "-framerate 15 ") {
		t.Fatalf("ffmpeg was not given the camera's rate: %q", args)
	}
	if strings.Contains(args, "wallclock") {
		t.Fatalf("ffmpeg still stamps frames by arrival: %q", args)
	}
}

// Every byte of a stream is the camera's, the first packet included: it is the one that
// names the camera, and it crossed the SIM before the name was known.
func TestAStreamIsMeteredUnderTheCamerasIdent(t *testing.T) {
	t.Parallel()
	traffic := meter.Open("", nil)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := live.New(live.Options{
		Dir: t.TempDir(), FFmpeg: fakeFFmpeg(t), Meter: traffic,
		Ident: func(sim string) string { return "8699" + sim },
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })

	conn, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	sent := 0
	for seq, kind := range []uint8{stream.FrameI, stream.FrameP} {
		b := frame(kind, 1, uint16(seq+1), "picture")
		if _, err := conn.Write(b); err != nil {
			t.Fatal(err)
		}
		sent += len(b)
	}
	_ = conn.Close()

	deadline := time.Now().Add(5 * time.Second)
	total := int64(0)
	for time.Now().Before(deadline) && total < int64(sent) {
		for _, u := range traffic.Flush() {
			if u.Ident != "8699951030000001" {
				t.Fatalf("counted under %q", u.Ident)
			}
			total = u.Bytes
		}
		time.Sleep(10 * time.Millisecond)
	}
	if total != int64(sent) {
		t.Fatalf("metered %d bytes, the camera sent %d", total, sent)
	}
}

func TestAStreamFromAnUnknownSenderIsNotMetered(t *testing.T) {
	t.Parallel()
	traffic := meter.Open("", nil)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := live.New(live.Options{
		Dir: t.TempDir(), FFmpeg: fakeFFmpeg(t), Meter: traffic,
		Known: func(string) bool { return false },
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })

	conn, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Write(frame(stream.FrameI, 1, 1, "picture")); err != nil {
		t.Fatal(err)
	}
	_ = conn.Close()
	time.Sleep(200 * time.Millisecond)
	if got := traffic.Flush(); len(got) != 0 {
		t.Fatalf("a stranger's stream was metered: %+v", got)
	}
}

func TestAStreamFromAnUnknownSenderGetsNoWriterAndIsHungUpOn(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := live.New(live.Options{
		Dir: dir, FFmpeg: fakeFFmpeg(t),
		Known:          func(string) bool { return false },
		PreAuthTimeout: 200 * time.Millisecond,
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })

	conn, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()
	if _, err := conn.Write(frame(stream.FrameI, 1, 1, "picture")); err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, err := conn.Read(make([]byte, 1)); err == nil || errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("the gateway kept a stranger's connection open: %v", err)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 0 {
		t.Fatalf("a stranger's stream got a directory: %v", entries)
	}
}
