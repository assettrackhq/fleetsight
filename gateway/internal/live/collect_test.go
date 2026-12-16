package live_test

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/live"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
)

type published []contract.Media

func (p *published) Media(m contract.Media) { *p = append(*p, m) }

// Two channels of one camera pressed to record in the same second are two clips.
func TestRecordingsOfTwoChannelsInTheSameSecondAreTwoRows(t *testing.T) {
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var rows published
	c := live.Collector{Files: media.Keeper{Store: store, Sink: &rows}}

	at := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	scratch := t.TempDir()
	for channel := 1; channel <= 2; channel++ {
		path := filepath.Join(scratch, "clip.mp4")
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		c.Keep(live.Recording{Ident: camera, Channel: channel, Path: path, StartedAt: at, EndedAt: at.Add(time.Minute)})
	}

	if len(rows) != 2 {
		t.Fatalf("rows: %+v", rows)
	}
	if rows[0].Key == rows[1].Key {
		t.Fatalf("both channels landed on the row %q", rows[0].Key)
	}
}
