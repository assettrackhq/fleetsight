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

// A BSJ camera set to GMT+1 that states it in 0x0131 has every report read in GMT+1, from the
// first one on: read as the standard's GMT+8 it landed seven hours early. The zone it stated
// outlives a restart.
func TestACameraThatStatesItsZoneReportsInUTC(t *testing.T) {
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
	addr := freeAddr(t)
	srv := ingest.New(ingest.Options{
		Addr:    addr,
		Decoder: &decode.Decoder{Loc: time.FixedZone("GMT+8", 8*3600), Clocks: clocks, Now: time.Now},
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
	if err := answerZone(dev); err != nil {
		t.Fatal(err)
	}
	// 15:24:48 on a GMT+1 clock, the 0xEB block carrying 0x0131: +1 hour, 0 minutes, flag 0.
	l := jt808.Location{
		Status: 0b01, Lat: 59329300, Lon: 18068600,
		Time: jt808.Time{Year: 26, Month: 12, Day: 16, Hour: 15, Minute: 24, Second: 48},
		Additions: []jt808.Addition{{ID: 0xEB, Data: []byte{
			0x00, 0x06, 0x00, 0x89, 0xff, 0xff, 0xff, 0xff,
			0x00, 0x0a, 0x01, 0x31, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0,
		}}},
	}
	if _, err := dev.Send(jt808.MsgLocation, l.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}

	var got []contract.Position
	platform.await(t, func(contract.Batch) bool {
		got = nil
		for _, b := range platform.all() {
			got = append(got, b.Positions...)
		}
		return len(got) >= 1
	})
	if want := time.Date(2026, 12, 16, 14, 24, 48, 0, time.UTC); !got[0].OccurredAt.Equal(want) {
		t.Fatalf("report at %v, want %v", got[0].OccurredAt, want)
	}
	again, err := clock.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if off, ok := again.Offset(ident); !ok || off != time.Hour {
		t.Fatalf("after a restart the camera reads %v %v, want UTC+1", off, ok)
	}
}
