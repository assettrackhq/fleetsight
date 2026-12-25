package live

import (
	"bytes"
	"errors"
	"os"
	"testing"
	"time"
)

// A dead preview does not end the recording the camera is still feeding.
func TestRecordingContinuesAcrossALiveSegmenterExit(t *testing.T) {
	t.Parallel()
	b := newOrderBench(t, keeps, keeps)
	b.ArmRecord("cam", 1)
	before := b.feedNumbered(60, 60)
	first := b.writers[chanKey("cam", 1)]
	if first == nil {
		t.Fatal("the live stream never started")
	}
	select {
	case <-first.seg.launched:
	case <-time.After(promptly):
		t.Fatal("the live segmenter never started")
	}
	// The process's reader reaches this callback for an unexpected ffmpeg exit. Keep
	// the fixture's cat processes, but fail just the live process's reporting path.
	first.onError(errors.New("live segmenter exited"))
	if b.Streaming("cam", 1) {
		t.Fatal("the failed live stream is still registered")
	}
	first.mu.Lock()
	if first.rec != nil {
		t.Fatal("the failed stream still owns its recorder")
	}
	first.mu.Unlock()
	b.mu.Lock()
	_, armed := b.pending[chanKey("cam", 1)]
	b.mu.Unlock()
	if !armed {
		t.Fatal("the next keyed stream did not inherit the recording request")
	}
	// A replacement stream carries a later camera clock; a repeated clock is ordered
	// against the old stream by the recorder on purpose.
	b.at += 2000
	after := b.feedNumbered(60, 60)
	second := b.writers[chanKey("cam", 1)]
	if second == nil || second == first {
		t.Fatal("the next key frame did not start a new stream")
	}
	if !b.Recording("cam", 1) {
		t.Fatal("the next stream did not take over the recording")
	}
	b.ends()
	for _, want := range [][]byte{before, after} {
		select {
		case rec := <-b.kept:
			bytesEqual(t, rec.Path, want)
		case <-time.After(promptly):
			t.Fatal("a recording was not drained")
		}
	}
	b.answers(delivered)
}

func bytesEqual(t *testing.T, file string, slices ...[]byte) {
	t.Helper()
	got, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	want := bytes.Join(slices, nil)
	if !bytes.Equal(got, want) {
		t.Fatalf("record %s: %d of %d bytes survived", file, commonPrefix(got, want), len(want))
	}
}

func commonPrefix(a, b []byte) int {
	i := 0
	for i < len(a) && i < len(b) && a[i] == b[i] {
		i++
	}
	return i
}
