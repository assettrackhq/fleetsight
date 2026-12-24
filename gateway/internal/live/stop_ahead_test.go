package live

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
)

// A slow, steady segmenter does not hold up a stop order: the recording gets the frames queued
// before the order at once, and the segmenter still gets all of them.
func TestAStopOrderDoesNotWaitForASlowSegmenter(t *testing.T) {
	t.Parallel()
	const size = 60 << 10
	for _, tc := range []struct {
		name   string
		frames int
		ends   bool
	}{{"while the stream runs", 40, false}, {"as the stream ends", 40, true}, {"in the first second", 14, false}} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			ffmpeg, segmented := filepath.Join(dir, "ffmpeg"), filepath.Join(dir, "segmented")
			execstub.Write(t, ffmpeg, "#!/bin/sh\nfor a in \"$@\"; do last=\"$a\"; done\n"+
				"case \"$last\" in *.mp4) cat > \"$last\" ;; *)\n"+
				"  while dd bs=65536 count=1 of=\"$last.part\" 2>/dev/null && [ -s \"$last.part\" ]; do\n"+
				"    cat \"$last.part\" >> \""+segmented+"\"; sleep 0.25\n  done ;; esac\n")
			kept := make(chan Recording, 1)
			s := New(Options{
				Dir: t.TempDir(), FFmpeg: ffmpeg, Linger: time.Second,
				Recorded: func(r Recording) { kept <- r },
			})
			s.ArmRecord("cam", 1)

			var sent bytes.Buffer
			for i := range tc.frames {
				frame := append([]byte{0, 0, 0, 1}, fmt.Sprintf("frame-%03d|", i)...)
				frame = append(frame, make([]byte, size-len(frame))...)
				sent.Write(frame)
				if err := s.Feed("cam", 1, stream.CodecH264, frame, i%15 == 0, uint64(i)*66); err != nil {
					t.Fatal(err)
				}
			}
			ended := make(chan struct{})
			go func() {
				defer close(ended)
				if tc.ends {
					s.EndFeed("cam", 1)
				}
			}()
			if tc.ends {
				for s.Streaming("cam", 1) {
					time.Sleep(time.Millisecond)
				}
			}

			started := time.Now()
			rec, err := s.Record("cam", 1, false)
			if took := time.Since(started); took > 3*time.Second {
				t.Errorf("the order was answered after %s", took)
			}
			if err != nil {
				t.Fatal(err)
			}
			got, err := os.ReadFile(rec.Path)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(got, sent.Bytes()) {
				t.Errorf("the recording holds %d of %d bytes", len(got), sent.Len())
			}
			if delivered := <-kept; delivered != *rec {
				t.Errorf("answered %+v, delivered %+v", *rec, delivered)
			}

			<-ended
			_ = s.Close()
			got, err = os.ReadFile(segmented)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(got, sent.Bytes()) {
				t.Errorf("the segmenter got %d of %d bytes, or not in order", len(got), sent.Len())
			}
		})
	}
}
