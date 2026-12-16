package gateway_test

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/terminal"

	"github.com/assettrackhq/fleetsight/gateway/internal/clock"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/ingest"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

// A camera set to Swedish winter time, read as the standard's GMT+8, landed seven hours early.
// Once its live reports agree on UTC+1 its positions arrive in UTC, and the zone outlives a restart.
func TestACameraOnItsOwnClockReportsInUTC(t *testing.T) {
	platform := newPlatform(t)
	defer platform.Close()
	out := sink.New(sink.Options{URL: platform.URL, Secret: "shh", Interval: 50 * time.Millisecond})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go out.Run(ctx)

	path := filepath.Join(t.TempDir(), "clocks.json")
	clocks, err := clock.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 16, 14, 24, 48, 0, time.UTC)
	addr := freeAddr(t)
	srv := ingest.New(ingest.Options{
		Addr:    addr,
		Decoder: &decode.Decoder{Loc: time.FixedZone("GMT+8", 8*3600), Clocks: clocks, Now: func() time.Time { return now }},
		Sink:    out,
	})
	go func() { _ = srv.Run() }()
	defer srv.Close()
	waitFor(t, addr)

	dev, err := terminal.Dial(addr, ident, jt808.V2019)
	if err != nil {
		t.Fatal(err)
	}
	defer dev.Close()
	if err := dev.Heartbeat(); err != nil {
		t.Fatal(err)
	}
	wall := now.Add(time.Hour)
	for i := 0; i < 3; i++ {
		l := jt808.Location{
			// ACC on, no fix: the camera sits indoors, as the one on production does.
			Status: 0b01, Lat: 59329300, Lon: 18068600, Speed: 300,
			Time: jt808.Time{
				Year: uint8(wall.Year() % 100), Month: uint8(wall.Month()), Day: uint8(wall.Day()),
				Hour: uint8(wall.Hour()), Minute: uint8(wall.Minute()), Second: uint8(wall.Second()),
			},
		}
		if _, err := dev.Send(jt808.MsgLocation, l.AppendBody(nil)); err != nil {
			t.Fatal(err)
		}
	}

	var last contract.Position
	platform.await(t, func(contract.Batch) bool {
		n := 0
		for _, b := range platform.all() {
			for _, p := range b.Positions {
				n, last = n+1, p
			}
		}
		return n >= 3
	})
	if !last.OccurredAt.Equal(now) {
		t.Fatalf("third report at %v, want %v", last.OccurredAt, now)
	}
	again, err := clock.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if off, ok := again.Offset(ident); !ok || off != time.Hour {
		t.Fatalf("after a restart the camera reads %v %v, want UTC+1", off, ok)
	}
}
