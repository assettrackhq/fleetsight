package live

import (
	"bytes"
	"os"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/routly/gateway/internal/contract"
	"github.com/assettrackhq/routly/gateway/internal/media"
)

type clipRows []contract.Media

func (r *clipRows) Media(m contract.Media) { *r = append(*r, m) }

// A recording started in the second the one before it did has a file and a clip of its own, and
// leaves the first one's alone when it ends with nothing recorded.
func TestRecordingsStartedInOneSecondAreSeparate(t *testing.T) {
	t.Parallel()
	// Like ffmpeg without -y, the stand-in refuses a file that exists.
	b := newOrderBench(t, `[ -e "$last" ] && exit 1; cat > "$last"`, keeps)
	b.feed(20, true)
	var began []string
	record := func(text string, key bool) (*Recording, []byte) {
		if _, err := b.Record("cam", 1, true); err != nil {
			t.Fatal(err)
		}
		frame := append([]byte{0, 0, 0, 1}, text...)
		if err := b.Feed("cam", 1, stream.CodecH264, frame, key, b.at); err != nil {
			t.Fatal(err)
		}
		b.at += 66
		rec, _ := b.Record("cam", 1, false)
		if rec != nil {
			began = append(began, rec.StartedAt.Format(time.DateTime))
		}
		return rec, frame
	}

	// The next whole second leaves all of it for the three recordings.
	time.Sleep(time.Until(time.Now().Truncate(time.Second).Add(time.Second)))
	first, firstFrame := record("first", true)
	second, secondFrame := record("second", true)
	none, _ := record("no key frame", false)
	if first == nil || second == nil || none != nil {
		t.Fatalf("recorded %+v, %+v, %+v, want two files and nothing", first, second, none)
	}
	if began[0] != began[1] {
		t.Skipf("the host was too slow to start both in one second: %q", began)
	}

	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var rows clipRows
	c := Collector{Files: media.Keeper{Store: store, Sink: &rows}}
	for rec, want := range map[*Recording][]byte{first: firstFrame, second: secondFrame} {
		held, err := os.ReadFile(rec.Path)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(held, want) {
			t.Errorf("%s holds %q, want %q", rec.Path, held, want)
		}
		c.Keep(*rec)
	}
	if len(rows) != 2 || rows[0].Key == rows[1].Key || rows[0].StorageKey == rows[1].StorageKey {
		t.Fatalf("the clips share a row or a stored file: %+v", rows)
	}
}
