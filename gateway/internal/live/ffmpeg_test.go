// The input arguments against a real ffmpeg, which the stub in live_test.go cannot stand in for.
package live

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestBFramesAreCutIntoSegments(t *testing.T) {
	t.Parallel()
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg is not installed")
	}
	src, err := os.Open(filepath.Join("testdata", "bframes.h264"))
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	dir := t.TempDir()
	cmd := exec.Command(ffmpeg, append(inputArgs("h264", 15),
		"-f", "hls", "-hls_segment_type", "fmp4", "-hls_time", "1", "-hls_list_size", "0",
		"-hls_segment_filename", filepath.Join(dir, "seg-%05d.m4s"),
		filepath.Join(dir, "index.m3u8"),
	)...)
	cmd.Stdin = src
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg: %v\n%s", err, out)
	}
	playlist, err := os.ReadFile(filepath.Join(dir, "index.m3u8"))
	if err != nil {
		t.Fatal(err)
	}
	// Four seconds with a key frame every second.
	if n := strings.Count(string(playlist), "#EXTINF:1.0"); n != 4 {
		t.Fatalf("want 4 one-second segments, got %d:\n%s", n, playlist)
	}
}
