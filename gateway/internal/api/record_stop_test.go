package api_test

import (
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/api"
	"github.com/assettrackhq/routly/gateway/internal/execstub"
	"github.com/assettrackhq/routly/gateway/internal/live"
)

// A stop order whose file takes longer than the server waits is answered in time, as carried
// out and with no word of a finished file.
func TestAStopOrderSaysWhenItsFileIsStillWritten(t *testing.T) {
	t.Parallel()
	ffmpeg := filepath.Join(t.TempDir(), "ffmpeg")
	execstub.Write(t, ffmpeg, "#!/bin/sh\nfor a in \"$@\"; do last=\"$a\"; done\n"+
		"case \"$last\" in *.mp4) cat > \"$last\"; exec sleep 60 ;; *) cat > /dev/null ;; esac\n")
	streams := live.New(live.Options{Dir: t.TempDir(), FFmpeg: ffmpeg, Linger: time.Millisecond})
	t.Cleanup(func() { _ = streams.Close() })
	r := setupCustom(t, nil, func(o *api.Options) { o.Live = streams }, nil)
	streams.ArmRecord(ident, 1)
	if err := streams.Feed(ident, 1, stream.CodecH264, []byte("\x00\x00\x00\x01key"), true, 0); err != nil {
		t.Fatal(err)
	}

	started := time.Now()
	code, out := r.post(t, "/record", `{"channel":1,"stop":true}`)
	if took := time.Since(started); took > 9*time.Second {
		t.Errorf("answered after %s, the server gives up after 10 s", took)
	}
	if code != http.StatusOK || out["writing"] != true || out["recording"] != false {
		t.Fatalf("answered %d: %v", code, out)
	}
	for _, field := range []string{"sizeBytes", "endedAt", "durationMs"} {
		if _, claimed := out[field]; claimed {
			t.Errorf("the answer claims a finished file: %v", out)
		}
	}
}
