package live

import (
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
)

// A stop order waiting behind a stalled segmenter is answered by what becomes of the recording,
// whose own ffmpeg still reads.
func TestAStopOrderBehindAStalledSegmenterAnswersForTheFile(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name     string
		recorded bool
	}{{"recorded", true}, {"not recorded", false}} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			ffmpeg := filepath.Join(t.TempDir(), "ffmpeg")
			execstub.Write(t, ffmpeg, "#!/bin/sh\nfor a in \"$@\"; do last=\"$a\"; done\n"+
				"case \"$last\" in *.mp4) cat > \"$last\" ;; *) exec sleep 60 ;; esac\n")
			kept := make(chan Recording, 1)
			s := New(Options{
				Dir: t.TempDir(), FFmpeg: ffmpeg, Linger: time.Millisecond,
				Recorded: func(r Recording) { kept <- r },
			})
			t.Cleanup(func() { _ = s.Close() })
			if tc.recorded {
				s.ArmRecord("cam", 1)
			}
			frame := make([]byte, 30<<10)
			for i := range 40 {
				if err := s.Feed("cam", 1, stream.CodecH264, frame, i%15 == 0, uint64(i)*66); err != nil {
					t.Fatal(err)
				}
			}

			rec, err := s.Record("cam", 1, false)
			if !tc.recorded {
				if !errors.Is(err, ErrNothingToRecord) {
					t.Fatalf("answer %+v, %v, want nothing to record", rec, err)
				}
				return
			}
			if err != nil || rec == nil {
				t.Fatalf("answer %+v, %v, want the recording", rec, err)
			}
			select {
			case got := <-kept:
				if got != *rec || got.SizeBytes == 0 {
					t.Fatalf("answered %+v, delivered %+v", *rec, got)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("the recording was not delivered")
			}
		})
	}
}

// The stream may end between the order finding its writer and the order being queued.
func TestAStopOrderAfterTheStreamEndedAnswersForTheFile(t *testing.T) {
	_, w, dir := orderWriter(t)
	warmWriter(t, w)
	if err := w.startRecording(filepath.Join(dir, "recordings"), "cam", 1, Arm{RequestID: "pull"}); err != nil {
		t.Fatal(err)
	}
	if err := w.write([]byte("kept"), true, 3000); err != nil {
		t.Fatal(err)
	}
	w.stop()
	if rec, err := w.stopRecordingOf("pull"); err != nil || rec.RequestID != "pull" {
		t.Fatalf("answer %+v, %v, want the recording", rec, err)
	}
	if _, err := w.stopRecordingOf("another"); !errors.Is(err, ErrNothingToRecord) {
		t.Fatalf("an order for another recording answered %v", err)
	}
}
