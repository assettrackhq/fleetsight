// One camera, one alarm, one POST: the whole path exercised over a real socket.
// The device is our own terminal client, so both halves of the protocol library are on trial too.
package gateway_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/jsatl"
	"github.com/assettrackhq/jt808/terminal"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/ingest"
	"github.com/assettrackhq/fleetsight/gateway/internal/rawlog"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

const ident = "869951030000001"

var deviceClock = jt808.Time{Year: 26, Month: 9, Day: 19, Hour: 20}

func TestACameraAlarmReachesThePlatform(t *testing.T) {
	platform := newPlatform(t)
	defer platform.Close()

	out := sink.New(sink.Options{URL: platform.URL, Secret: "shh", Interval: 100 * time.Millisecond})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go out.Run(ctx)

	addr := freeAddr(t)
	srv := ingest.New(ingest.Options{
		Addr:       addr,
		AttachHost: "127.0.0.1",
		AttachPort: 18809,
		Decoder:    &decode.Decoder{Loc: time.FixedZone("GMT+8", 8*3600), Now: time.Now},
		Sink:       out,
	})
	go func() { _ = srv.Run() }()
	defer srv.Close()
	waitFor(t, addr)

	// A real camera registers, authenticates, then reports. So does this one.
	dev, err := terminal.Dial(addr, ident, jt808.V2019)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer dev.Close()

	code, err := dev.Register(jt808.Register{Manufacturer: "BSJ", Model: "JC400"}, 3*time.Second)
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	if err := dev.Auth(code); err != nil {
		t.Fatalf("auth: %v", err)
	}
	if err := answerZone(dev); err != nil {
		t.Fatalf("zone answer: %v", err)
	}
	if _, err := dev.Send(jt808.MsgLocation, fatigueReport()); err != nil {
		t.Fatalf("report: %v", err)
	}

	batch := platform.await(t, func(b contract.Batch) bool { return len(b.Events) > 0 })

	if len(batch.Positions) == 0 {
		t.Fatal("the alarm arrived without the position it happened at")
	}
	e := batch.Events[0]
	if e.Ident != ident || e.Type != "fatigue" || e.Severity != 5 {
		t.Fatalf("event: %+v", e)
	}
	if e.Lat == nil || fmt.Sprintf("%.4f", *e.Lat) != "59.3293" {
		t.Fatalf("position on the event: %+v", e)
	}
	if e.AlarmNo == "" {
		t.Fatal("no alarm number, so the clip could never be asked for")
	}

	// The platform is told the camera is online without asking anything.
	if len(batch.Health) == 0 && len(platform.all()) < 2 {
		t.Fatal("no health report for a camera that just connected")
	}
	if got := srv.Sessions().Devices(); len(got) != 1 || got[0].Events != 1 {
		t.Fatalf("session bookkeeping: %+v", got)
	}
	if s := out.Stats(); s.Dropped != 0 || s.Failed != 0 {
		t.Fatalf("sink lost data: %+v", s)
	}
}

// The first day with a camera nobody has profiled is spent asking what it sends that the
// gateway throws away. This is that question, answered over a socket.
func TestWhatTheGatewayCannotReadIsWrittenDown(t *testing.T) {
	platform := newPlatform(t)
	defer platform.Close()

	out := sink.New(sink.Options{URL: platform.URL, Secret: "shh", Interval: 50 * time.Millisecond})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go out.Run(ctx)

	journal, err := rawlog.Open(filepath.Join(t.TempDir(), "raw.jsonl"), time.Now)
	if err != nil {
		t.Fatalf("journal: %v", err)
	}
	defer journal.Close()

	dec := &decode.Decoder{Loc: time.FixedZone("GMT+8", 8*3600), Now: time.Now}
	dec.Unknown = func(id uint8, data []byte, f decode.Frame) {
		journal.Note("addition", f.Ident, uint32(id), data)
	}

	addr := freeAddr(t)
	srv := ingest.New(ingest.Options{Addr: addr, Decoder: dec, Sink: out, Raw: journal})
	go func() { _ = srv.Run() }()
	defer srv.Close()
	waitFor(t, addr)

	dev, err := terminal.Dial(addr, ident, jt808.V2019)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer dev.Close()
	code, err := dev.Register(jt808.Register{Manufacturer: "BSJ", Model: "JC400"}, 3*time.Second)
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	if err := dev.Auth(code); err != nil {
		t.Fatalf("auth: %v", err)
	}
	if err := answerZone(dev); err != nil {
		t.Fatalf("zone answer: %v", err)
	}

	// 0x0900 is the standard's pass-through: a real message this gateway has no case for.
	if _, err := dev.Send(0x0900, []byte{0xf0, 0x01, 0x02}); err != nil {
		t.Fatalf("pass-through: %v", err)
	}
	// And a location report carrying a field that is nobody's: not telemetry, not an
	// alarm, no dialect loaded. The report still has to be read; only the field is news.
	report := jt808.Location{
		Status: 0b11, Lat: 59329300, Lon: 18068600, Speed: 300, Time: deviceClock,
		Additions: []jt808.Addition{{ID: 0xe5, Data: []byte{0x07, 0x08}}},
	}
	if _, err := dev.Send(jt808.MsgLocation, report.AppendBody(nil)); err != nil {
		t.Fatalf("report: %v", err)
	}

	// The heartbeat the session layer answers by itself must not be in there: a journal
	// that cries about every normal message is one nobody reads on the day it matters.
	if err := dev.Heartbeat(); err != nil {
		t.Fatalf("heartbeat: %v", err)
	}
	platform.await(t, func(b contract.Batch) bool { return len(b.Positions) > 0 })

	var seen []rawlog.Entry
	for range 50 {
		if seen = journal.Seen(); len(seen) >= 2 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	byID := map[string]rawlog.Entry{}
	for _, e := range seen {
		byID[e.ID] = e
	}
	if len(seen) != 2 {
		t.Fatalf("want the two things nobody reads and nothing else, got %+v", seen)
	}
	if got := byID["0x0900"]; got.Kind != "message" || got.Sample != "f00102" {
		t.Fatalf("the unknown message did not keep its bytes: %+v", got)
	}
	if got := byID["0x00e5"]; got.Kind != "addition" || got.Sample != "0708" {
		t.Fatalf("the unknown addition did not keep its bytes: %+v", got)
	}
}

// ——— the platform side of the wire ———

type platform struct {
	*httptest.Server
	mu      sync.Mutex
	batches []contract.Batch
}

func newPlatform(t *testing.T) *platform {
	t.Helper()
	p := &platform{}
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b contract.Batch
		if err := json.NewDecoder(r.Body).Decode(&b); err != nil {
			t.Errorf("platform could not read the batch: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		p.mu.Lock()
		p.batches = append(p.batches, b)
		p.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	return p
}

func (p *platform) all() []contract.Batch {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]contract.Batch(nil), p.batches...)
}

func (p *platform) await(t *testing.T, match func(contract.Batch) bool) contract.Batch {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		for _, b := range p.all() {
			if match(b) {
				return b
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("nothing matching arrived; got %d batches", len(p.all()))
	return contract.Batch{}
}

// answerZone answers the zone question the gateway asks on connect.
func answerZone(dev *terminal.Client) error {
	body := append([]byte{0}, []byte("*getinfo:system#RTC:2026-12-20 18:26:00#GMT:+0:0*")...)
	_, err := dev.Send(jt808.MsgID(0x6006), body)
	return err
}

// fatigueReport is a 0x0200 in Stockholm at 62.4 km/h carrying a first-level T/JSATL12
// fatigue alarm with two attachments waiting on the camera.
func fatigueReport() []byte {
	a := jsatl.Alarm{
		Ext: jsatl.ExtDMS, ID: 42, Flag: jsatl.FlagStart,
		Type: jsatl.DMSFatigue, Level: jsatl.LevelSevere, Fatigue: 7,
		Speed: 62, Altitude: 120, Lat: 59329300, Lon: 18068600, Time: deviceClock, Status: 0b11,
		Sign: jsatl.Sign{
			Terminal: [7]byte{'0', '0', '0', '0', '0', '0', '1'},
			Time:     deviceClock, Serial: 7, Count: 2,
		},
	}
	l := jt808.Location{
		Status: 0b11, Lat: 59329300, Lon: 18068600, Altitude: 120, Speed: 624, Heading: 90,
		Time:      deviceClock,
		Additions: []jt808.Addition{{ID: jsatl.ExtDMS, Data: a.AppendData(nil)}},
	}
	return l.AppendBody(nil)
}

func freeAddr(t *testing.T) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("pick a port: %v", err)
	}
	addr := l.Addr().String()
	_ = l.Close()
	return addr
}

func waitFor(t *testing.T, addr string) {
	t.Helper()
	for range 50 {
		if c, err := net.DialTimeout("tcp", addr, 100*time.Millisecond); err == nil {
			_ = c.Close()
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("gateway never came up on %s", addr)
}
