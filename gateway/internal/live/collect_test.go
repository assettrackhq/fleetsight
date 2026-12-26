package live_test

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/contract"
	"github.com/assettrackhq/routly/gateway/internal/live"
	"github.com/assettrackhq/routly/gateway/internal/media"
)

type published []contract.Media

func (p *published) Media(m contract.Media) { *p = append(*p, m) }

// Two channels of one camera pressed to record in the same second are two clips.
func TestRecordingsOfTwoChannelsInTheSameSecondAreTwoRows(t *testing.T) {
	t.Parallel()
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

func TestAMarkedRecordingStaysUTC(t *testing.T) {
	t.Parallel()
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var rows published
	c := live.Collector{Files: media.Keeper{Store: store, Sink: &rows}}
	path := filepath.Join(t.TempDir(), "clip.mp4")
	if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	at := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	c.Keep(live.Recording{Ident: camera, Channel: 1, UTC: true, Path: path, StartedAt: at, EndedAt: at.Add(time.Minute)})
	if len(rows) != 1 || !rows[0].UTC {
		t.Fatalf("a recording already in UTC was not marked: %+v", rows)
	}
}

func TestAPulledClipIsNotMarkedUTC(t *testing.T) {
	t.Parallel()
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var rows published
	c := live.Collector{Files: media.Keeper{Store: store, Sink: &rows}}
	path := filepath.Join(t.TempDir(), "clip.mp4")
	if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	at := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	c.Keep(live.Recording{Ident: camera, Channel: 1, UTC: true, RequestID: "pull-1", FootageAt: at, Path: path, StartedAt: at, EndedAt: at.Add(time.Minute)})
	if len(rows) != 1 {
		t.Fatalf("rows: %+v", rows)
	}
	if rows[0].RequestID != "pull-1" || rows[0].UTC || rows[0].Kind != "clip" {
		t.Fatalf("a pulled clip carried utc or the wrong shape: %+v", rows[0])
	}
	if !rows[0].StartedAt.Equal(at) || rows[0].FilmedAt == nil || !rows[0].FilmedAt.Equal(at) {
		t.Fatalf("the first part did not share its raw footage origin: %+v", rows[0])
	}
}
