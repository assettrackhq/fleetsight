package ingest

import (
	"fmt"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"

	"github.com/assettrackhq/routly/gateway/internal/rawlog"
)

func TestUnreadableMediaBodiesReachTheRawLog(t *testing.T) {
	t.Parallel()
	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	r := newRig(t, Options{Raw: raw})
	dev := r.camera(t, "1001")
	if _, err := dev.Send(jt808.MsgMultimedia, []byte{1, 2, 3}); err != nil {
		t.Fatal(err)
	}
	if _, err := dev.Send(jt808.MsgFTPUploadDone, []byte{0}); err != nil {
		t.Fatal(err)
	}
	want := map[string]bool{
		fmt.Sprintf("%#04x", uint32(jt808.MsgMultimedia)):    false,
		fmt.Sprintf("%#04x", uint32(jt808.MsgFTPUploadDone)): false,
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		for _, e := range raw.Seen() {
			if _, ok := want[e.ID]; ok {
				want[e.ID] = true
			}
		}
		if want[fmt.Sprintf("%#04x", uint32(jt808.MsgMultimedia))] && want[fmt.Sprintf("%#04x", uint32(jt808.MsgFTPUploadDone))] {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("unreadable media bodies missing from raw log: seen %+v", raw.Seen())
}
