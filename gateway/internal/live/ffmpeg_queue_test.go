package live

import (
	"bufio"
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
)

// A card can deliver a whole recording without network pacing. Nothing between Feed and
// the two ffmpeg inputs sleeps, so this measures which pictures survive the writer queue.
func TestAnUnpacedRecordingKeepsEveryFrame(t *testing.T) {
	t.Parallel()
	frames := fixtureAccessUnits(t)
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg is not installed")
	}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Skip("ffprobe is not installed")
	}

	dir := t.TempDir()
	kept := make(chan Recording, 1)
	s := New(Options{
		Dir: dir, FFmpeg: ffmpeg, Linger: time.Millisecond,
		Recorded: func(r Recording) { kept <- r },
	})
	t.Cleanup(func() {
		_ = s.Close()
		waitRemoved(t, filepath.Join(dir, "cam", "1"))
	})
	s.ArmPull("cam", 1, Arm{RequestID: "unpaced"})

	const repeats = 13
	sent := 0
	for range repeats {
		for _, frame := range frames {
			at := uint64(sent) * msPerSecond / 15
			if err := s.Feed("cam", 1, stream.CodecH264, frame.data, frame.key, at); err != nil {
				t.Fatal(err)
			}
			sent++
		}
	}
	s.EndFeed("cam", 1)

	var rec Recording
	select {
	case rec = <-kept:
	case <-time.After(15 * time.Second):
		t.Fatal("the recording was not finished")
	}
	cmd := exec.Command(ffprobe,
		"-v", "error", "-select_streams", "v:0", "-count_packets",
		"-show_entries", "stream=nb_read_packets", "-of", "default=nokey=1:noprint_wrappers=1",
		rec.Path,
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("ffprobe: %v\n%s", err, out)
	}
	count, err := strconv.Atoi(strings.TrimSpace(string(out)))
	if err != nil {
		t.Fatalf("ffprobe packet count: %v: %q", err, out)
	}
	if count != sent {
		t.Fatalf("the recording holds %d of %d frames sent without pacing", count, sent)
	}
}

func fixtureAccessUnits(t *testing.T) []heldFrame {
	t.Helper()
	src, err := os.Open(filepath.Join("testdata", "bframes.h264"))
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	sc := bufio.NewScanner(src)
	sc.Buffer(make([]byte, 0, 1<<20), 1<<20)
	sc.Split(splitFixtureNAL)

	var frames []heldFrame
	var unit []byte
	var hasSlice, key bool
	flush := func() {
		if len(unit) > 0 {
			frames = append(frames, heldFrame{data: bytes.Clone(unit), key: key})
			unit, hasSlice, key = nil, false, false
		}
	}
	for sc.Scan() {
		nal := sc.Bytes()
		kind := fixtureNALType(nal)
		slice := kind == 1 || kind == 5
		if hasSlice && (slice || kind == 7 || kind == 8 || kind == 6) {
			flush()
		}
		if slice {
			hasSlice = true
		}
		if kind == 5 {
			key = true
		}
		unit = append(unit, nal...)
	}
	if err := sc.Err(); err != nil {
		t.Fatal(err)
	}
	flush()
	if len(frames) != 60 {
		t.Fatalf("the fixture has %d access units, want 60", len(frames))
	}
	return frames
}

var fixtureShortStart = []byte{0, 0, 1}

func splitFixtureNAL(data []byte, atEOF bool) (int, []byte, error) {
	if len(data) < 4 {
		if atEOF && len(data) > 0 {
			return len(data), data, nil
		}
		return 0, nil, nil
	}
	i := bytes.Index(data[3:], fixtureShortStart)
	if i < 0 {
		if atEOF {
			return len(data), data, nil
		}
		return 0, nil, nil
	}
	end := 3 + i
	if data[end-1] == 0 {
		end--
	}
	return end, data[:end], nil
}

func fixtureNALType(nal []byte) byte {
	at := 3
	if bytes.HasPrefix(nal, startCode) {
		at = 4
	}
	if len(nal) <= at {
		return 0
	}
	return nal[at] & 0x1f
}
