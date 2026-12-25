package live

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
)

// A stream that ends hands ffmpeg everything it queued, however late or slowly ffmpeg reads.
func TestAStreamsEndKeepsEveryFrameOfABusyFFmpeg(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, read string
		frames     int
	}{
		{"starts reading late", "sleep 0.4\ncat > \"$last\"\n", 60},
		{"reads slowly", ": > \"$last\"\n" +
			"while dd bs=8192 count=1 of=\"$last.part\" 2>/dev/null && [ -s \"$last.part\" ]; do\n" +
			"  cat \"$last.part\" >> \"$last\"\n  sleep 0.01\ndone\n", 150},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			ffmpeg := filepath.Join(t.TempDir(), "ffmpeg")
			execstub.Write(t, ffmpeg, "#!/bin/sh\nfor a in \"$@\"; do last=\"$a\"; done\n"+tc.read)
			kept := make(chan Recording, 1)
			dir := t.TempDir()
			s := New(Options{
				Dir: dir, FFmpeg: ffmpeg, Linger: time.Millisecond,
				Recorded: func(r Recording) { kept <- r },
			})
			t.Cleanup(func() {
				_ = s.Close()
				waitRemoved(t, filepath.Join(dir, "cam", "1"))
			})
			s.ArmPull("cam", 1, Arm{RequestID: "pull"})

			frame := append([]byte{0, 0, 0, 1, '|'}, bytes.Repeat([]byte("x"), 8000)...)
			for i := range tc.frames {
				if err := s.Feed("cam", 1, stream.CodecH264, frame, i%15 == 0, uint64(i)*66); err != nil {
					t.Fatal(err)
				}
			}
			s.EndFeed("cam", 1)

			select {
			case rec := <-kept:
				fed, err := os.ReadFile(rec.Path)
				if err != nil {
					t.Fatal(err)
				}
				if got := bytes.Count(fed, []byte("|")); got != tc.frames {
					t.Fatalf("the recording holds %d of %d frames", got, tc.frames)
				}
			case <-time.After(20 * time.Second):
				t.Fatal("the recording was not finished")
			}
		})
	}
}

// The server registers a writer before its first frame is queued, so Close can stop it in between.
func TestAWriterStopsBeforeItsFirstFrame(t *testing.T) {
	t.Parallel()
	_, w, _ := orderWriter(t)
	w.stop()
}

// A frame counts as progress while it is being read: a large one can take ffmpeg longer than
// stop waits between two looks.
func TestAStreamsEndKeepsALargeLastFrame(t *testing.T) {
	t.Parallel()
	ffmpeg := filepath.Join(t.TempDir(), "ffmpeg")
	execstub.Write(t, ffmpeg, "#!/bin/sh\nfor a in \"$@\"; do last=\"$a\"; done\n: > \"$last\"\n"+
		"while dd bs=8192 count=1 of=\"$last.part\" 2>/dev/null && [ -s \"$last.part\" ]; do\n"+
		"  cat \"$last.part\" >> \"$last\"\n  sleep 0.07\ndone\n")
	kept := make(chan Recording, 1)
	dir := t.TempDir()
	s := New(Options{
		Dir: dir, FFmpeg: ffmpeg, Linger: time.Millisecond,
		Recorded: func(r Recording) { kept <- r },
	})
	t.Cleanup(func() {
		_ = s.Close()
		waitRemoved(t, filepath.Join(dir, "cam", "1"))
	})
	s.ArmPull("cam", 1, Arm{RequestID: "pull"})

	small := append([]byte{0, 0, 0, 1}, bytes.Repeat([]byte("x"), 100)...)
	large := append([]byte{0, 0, 0, 1}, bytes.Repeat([]byte("x"), 280<<10)...)
	const before = 16
	for i := range before {
		if err := s.Feed("cam", 1, stream.CodecH264, small, i == 0, uint64(i)*66); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Feed("cam", 1, stream.CodecH264, large, true, before*66); err != nil {
		t.Fatal(err)
	}
	s.EndFeed("cam", 1)

	select {
	case rec := <-kept:
		if want := int64(before*len(small) + len(large)); rec.SizeBytes != want {
			t.Fatalf("the recording holds %d of %d bytes", rec.SizeBytes, want)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("the recording was not finished")
	}
}
