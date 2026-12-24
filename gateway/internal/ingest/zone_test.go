package ingest

import (
	"bytes"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/terminal"

	clockbook "github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/contract"
	"github.com/assettrackhq/routly/gateway/internal/decode"
	"github.com/assettrackhq/routly/gateway/internal/rawlog"
)

type rawCam struct {
	conn net.Conn
	dev  *terminal.Client
}

func (r *rig) rawCamera(t *testing.T, ident string, v jt808.Version) *rawCam {
	t.Helper()
	conn := dial(t, r.addr)
	return &rawCam{conn: conn, dev: terminal.New(conn, ident, v)}
}

func (c *rawCam) read(t *testing.T) *jt808.Message {
	t.Helper()
	if err := c.conn.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	m, err := c.dev.Read()
	if err != nil || m == nil {
		t.Fatalf("camera read: %v", err)
	}
	return m.Clone()
}

// synced sends a message the server records in the raw log and waits for it, proving every
// message sent before it on this session has been handled.
func (c *rawCam) synced(t *testing.T, raw *rawlog.Log) {
	t.Helper()
	const syncID jt808.MsgID = 0x0900
	if _, err := c.dev.Send(syncID, []byte{1}); err != nil {
		t.Fatal(err)
	}
	want := fmt.Sprintf("%#04x", uint32(syncID))
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		for _, e := range raw.Seen() {
			if e.ID == want {
				return
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("sync message %s never reached the raw log", want)
}

func (c *rawCam) register(t *testing.T, v jt808.Version) string {
	t.Helper()
	if _, err := c.dev.Send(jt808.MsgRegister, jt808.Register{Manufacturer: "BSJ", Model: "EH26"}.AppendBody(nil, v)); err != nil {
		t.Fatal(err)
	}
	for {
		m := c.read(t)
		if m.Header.ID != jt808.MsgRegisterReply {
			continue
		}
		var reply jt808.RegisterReply
		if err := reply.Decode(m.Body); err != nil {
			t.Fatal(err)
		}
		if reply.Result != jt808.RegisterOK {
			t.Fatalf("registration refused: %+v", reply)
		}
		return reply.Code
	}
}

// zoneBody is a 0x6006 answer whose RTC agrees with the gateway's clock plus gmt.
func zoneBody(rtc time.Time, gmt string) []byte {
	return []byte(fmt.Sprintf("\x00*getinfo:system#RTC:%s#GMT:%s*",
		rtc.UTC().Format("2006-01-02 15:04:05"), gmt))
}

// A camera on 2013 framing is asked for its zone with the urgent flag only and the command text.
func TestAConnectingCameraIsAskedItsZone(t *testing.T) {
	r := newRig(t, Options{})
	c := r.rawCamera(t, "2081107352", jt808.V2013)
	if _, err := c.dev.Send(jt808.MsgRegister, jt808.Register{Manufacturer: "BSJ", Model: "EH26"}.AppendBody(nil, jt808.V2013)); err != nil {
		t.Fatal(err)
	}
	var gotZone, gotReply bool
	for !gotZone || !gotReply {
		m := c.read(t)
		switch m.Header.ID {
		case jt808.MsgTextMessage:
			gotZone = true
			want := append([]byte{0x01}, []byte("*getinfo#system*")...)
			if !bytes.Equal(m.Body, want) {
				t.Fatalf("zone question body = %x, want %x", m.Body, want)
			}
		case jt808.MsgRegisterReply:
			gotReply = true
		}
	}
}

// A report that arrives before the camera answers waits for the answer and is read in the zone
// the answer states; nothing goes out before it.
func TestAReportBeforeTheZoneAnswerWaitsForIt(t *testing.T) {
	clocks, err := clockbook.Open("")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	r := newRig(t, Options{Decoder: &decode.Decoder{Loc: time.UTC, Clocks: clocks, Now: time.Now}, Raw: raw})
	c := r.rawCamera(t, "2081107352", jt808.V2019)
	code := c.register(t, jt808.V2019)
	if err := c.dev.Auth(code); err != nil {
		t.Fatal(err)
	}

	l := jt808.Location{
		Status: 0b11, Lat: 59329300, Lon: 18068600, Speed: 300,
		Time: jt808.Time{Year: 26, Month: 12, Day: 20, Hour: 18},
	}
	if _, err := c.dev.Send(jt808.MsgLocation, l.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	c.synced(t, raw)
	if got := len(r.plat.all().Positions); got != 0 {
		t.Fatalf("a report was emitted before the camera stated its zone: %d", got)
	}

	body := zoneBody(time.Now().Add(time.Hour), "+1:0")
	if _, err := c.dev.Send(msgSystemInfo, body); err != nil {
		t.Fatal(err)
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) > 0 }) {
		t.Fatal("the held report was not released after the zone answer")
	}
	got := r.plat.all().Positions[0]
	if want := time.Date(2026, 12, 20, 17, 0, 0, 0, time.UTC); !got.OccurredAt.Equal(want) {
		t.Fatalf("report at %v, want %v in the answered zone", got.OccurredAt, want)
	}
	if off, ok := clocks.Offset("2081107352"); !ok || off != time.Hour {
		t.Fatalf("declared %v %v, want UTC+1", off, ok)
	}
}

// With no answer, the wait ends on its own timer and the held report goes out without
// another message from the camera.
func TestHeldReportsAreReleasedByTheTimer(t *testing.T) {
	old := zoneWait
	zoneWait = 500 * time.Millisecond
	t.Cleanup(func() { zoneWait = old })

	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	r := newRig(t, Options{Raw: raw})
	cam := r.rawCamera(t, "1001", jt808.V2019)
	code := cam.register(t, jt808.V2019)
	if err := cam.dev.Auth(code); err != nil {
		t.Fatal(err)
	}
	report := fix(5, 0)
	if _, err := cam.dev.Send(jt808.MsgLocation, report.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	cam.synced(t, raw)
	if got := len(r.plat.all().Positions); got != 0 {
		t.Fatalf("a held report went out before the deadline: %d", got)
	}

	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) > 0 }) {
		t.Fatal("a report held past the deadline was not released by the timer")
	}
	got := r.plat.all().Positions[0]
	if want := time.Date(2026, 9, 19, 20, 0, 5, 0, time.UTC); !got.OccurredAt.Equal(want) {
		t.Fatalf("report at %v, want %v", got.OccurredAt, want)
	}
}

// A camera that hangs up before answering still has its first reports read, before it is gone.
func TestHeldReportsAreReleasedWhenTheCameraCloses(t *testing.T) {
	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	r := newRig(t, Options{Raw: raw})
	cam := r.rawCamera(t, "1001", jt808.V2019)
	code := cam.register(t, jt808.V2019)
	if err := cam.dev.Auth(code); err != nil {
		t.Fatal(err)
	}
	report := fix(6, 0)
	if _, err := cam.dev.Send(jt808.MsgLocation, report.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	cam.synced(t, raw)
	if got := len(r.plat.all().Positions); got != 0 {
		t.Fatalf("a held report went out before the camera closed: %d", got)
	}

	_ = cam.dev.Close()
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) > 0 }) {
		t.Fatal("a report held when the camera closed was lost")
	}
}

// A zone answer declares the zone before releasing the reports held for it.
func TestAZoneAnswerDeclaresBeforeReleasingHeldReports(t *testing.T) {
	t.Parallel()
	c := &clock{t: time.Date(2026, 12, 20, 18, 0, 0, 0, time.UTC)}
	clocks, err := clockbook.Open("")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	r := newRig(t, Options{
		Now:     c.now,
		Raw:     raw,
		Decoder: &decode.Decoder{Loc: time.UTC, Clocks: clocks, Now: c.now},
	})
	cam := r.rawCamera(t, "2081107352", jt808.V2019)
	code := cam.register(t, jt808.V2019)
	if err := cam.dev.Auth(code); err != nil {
		t.Fatal(err)
	}

	l := jt808.Location{
		Status: 0b11, Lat: 59329300, Lon: 18068600, Speed: 300,
		Time: jt808.Time{Year: 26, Month: 12, Day: 20, Hour: 18},
	}
	if _, err := cam.dev.Send(jt808.MsgLocation, l.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	cam.synced(t, raw)
	if got := len(r.plat.all().Positions); got != 0 {
		t.Fatalf("a report was emitted before the camera stated its zone: %d", got)
	}

	body := zoneBody(c.now().Add(time.Hour), "+1:0")
	if _, err := cam.dev.Send(msgSystemInfo, body); err != nil {
		t.Fatal(err)
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) > 0 }) {
		t.Fatal("the late zone answer did not release the held report")
	}
	got := r.plat.all().Positions[0]
	if want := time.Date(2026, 12, 20, 17, 0, 0, 0, time.UTC); !got.OccurredAt.Equal(want) {
		t.Fatalf("report at %v, want %v in the answered zone", got.OccurredAt, want)
	}
	if off, ok := clocks.Offset("2081107352"); !ok || off != time.Hour {
		t.Fatalf("declared %v %v, want UTC+1", off, ok)
	}
}

// A backlog waits for the zone answer and its items are read in the answered zone.
func TestAHeldBacklogIsReleasedInTheAnsweredZone(t *testing.T) {
	clocks, err := clockbook.Open("")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	r := newRig(t, Options{Decoder: &decode.Decoder{Loc: time.UTC, Clocks: clocks, Now: time.Now}, Raw: raw})
	cam := r.rawCamera(t, "2081107352", jt808.V2019)
	code := cam.register(t, jt808.V2019)
	if err := cam.dev.Auth(code); err != nil {
		t.Fatal(err)
	}

	item := jt808.Location{
		Status: 0b11, Lat: 59329300, Lon: 18068600, Speed: 300,
		Time: jt808.Time{Year: 26, Month: 12, Day: 20, Hour: 18},
	}
	batch := jt808.Batch{Stored: 1, Items: []jt808.Location{item}}
	if _, err := cam.dev.Send(jt808.MsgLocationBatch, batch.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	cam.synced(t, raw)
	if got := len(r.plat.all().Positions); got != 0 {
		t.Fatalf("a backlog item was emitted before the camera stated its zone: %d", got)
	}

	body := zoneBody(time.Now().Add(time.Hour), "+1:0")
	if _, err := cam.dev.Send(msgSystemInfo, body); err != nil {
		t.Fatal(err)
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) > 0 }) {
		t.Fatal("the held backlog was not released after the zone answer")
	}
	got := r.plat.all().Positions[0]
	if want := time.Date(2026, 12, 20, 17, 0, 0, 0, time.UTC); !got.OccurredAt.Equal(want) {
		t.Fatalf("backlog item at %v, want %v in the answered zone", got.OccurredAt, want)
	}
	if got.Kind != "stored" {
		t.Fatalf("backlog kind = %q, want stored", got.Kind)
	}
}

// A pushed file is not held for the zone answer: its acknowledgement must go out at once
// or the camera resends it.
func TestAMediaUploadIsNotHeldForTheZone(t *testing.T) {
	clocks, err := clockbook.Open("")
	if err != nil {
		t.Fatal(err)
	}
	r := newRig(t, Options{Decoder: &decode.Decoder{Loc: time.UTC, Clocks: clocks, Now: time.Now}})
	cam := r.rawCamera(t, "2081107352", jt808.V2019)
	code := cam.register(t, jt808.V2019)
	if err := cam.dev.Auth(code); err != nil {
		t.Fatal(err)
	}

	up := jt808.Multimedia{
		ID: 5, Kind: 0, Format: 0, Data: []byte{0xff, 0xd8},
		Position: jt808.Location{
			Status: 0b11, Lat: 59329300, Lon: 18068600, Speed: 300,
			Time: jt808.Time{Year: 26, Month: 12, Day: 20, Hour: 18},
		},
	}
	if _, err := cam.dev.Send(jt808.MsgMultimedia, up.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	for {
		m := cam.read(t)
		if m.Header.ID == jt808.MsgMediaReply {
			break
		}
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Media) > 0 }) {
		t.Fatal("a media upload was held for the zone answer")
	}
	got := r.plat.all().Media[0]
	if want := time.Date(2026, 12, 20, 18, 0, 0, 0, time.UTC); !got.StartedAt.Equal(want) {
		t.Fatalf("media started at %v, want %v in the default zone", got.StartedAt, want)
	}
	if off, ok := clocks.Offset("2081107352"); ok {
		t.Fatalf("declared %v, want none", off)
	}
}

// A zone the clock book refuses is not declared, and the wait still ends.
func TestAnUnacceptedZoneStillReleasesHeldReports(t *testing.T) {
	clocks, err := clockbook.Open("")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	r := newRig(t, Options{Decoder: &decode.Decoder{Loc: time.UTC, Clocks: clocks, Now: time.Now}, Raw: raw})
	cam := r.rawCamera(t, "2081107352", jt808.V2019)
	code := cam.register(t, jt808.V2019)
	if err := cam.dev.Auth(code); err != nil {
		t.Fatal(err)
	}

	l := jt808.Location{
		Status: 0b11, Lat: 59329300, Lon: 18068600, Speed: 300,
		Time: jt808.Time{Year: 26, Month: 12, Day: 20, Hour: 18},
	}
	if _, err := cam.dev.Send(jt808.MsgLocation, l.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	cam.synced(t, raw)

	body := zoneBody(time.Now().Add(15*time.Hour), "+15:0")
	if _, err := cam.dev.Send(msgSystemInfo, body); err != nil {
		t.Fatal(err)
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) > 0 }) {
		t.Fatal("a refused zone left the wait armed")
	}
	got := r.plat.all().Positions[0]
	if want := time.Date(2026, 12, 20, 18, 0, 0, 0, time.UTC); !got.OccurredAt.Equal(want) {
		t.Fatalf("report at %v, want %v in the default zone", got.OccurredAt, want)
	}
	if off, ok := clocks.Offset("2081107352"); ok {
		t.Fatalf("declared %v, want none", off)
	}
}

// A camera whose RTC is UTC while its GMT is +8 states the watermark's zone, not its
// clock's; the zone is not declared and the held report keeps the default zone.
func TestAZoneThatDisagreesWithTheCameraClockIsNotDeclared(t *testing.T) {
	t.Parallel()
	c := &clock{t: time.Date(2026, 12, 20, 18, 0, 0, 0, time.UTC)}
	clocks, err := clockbook.Open("")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := rawlog.Open("", time.Now)
	if err != nil {
		t.Fatal(err)
	}
	r := newRig(t, Options{
		Now:     c.now,
		Raw:     raw,
		Decoder: &decode.Decoder{Loc: time.UTC, Clocks: clocks, Now: c.now},
	})
	cam := r.rawCamera(t, "2081107352", jt808.V2019)
	code := cam.register(t, jt808.V2019)
	if err := cam.dev.Auth(code); err != nil {
		t.Fatal(err)
	}

	l := jt808.Location{
		Status: 0b11, Lat: 59329300, Lon: 18068600, Speed: 300,
		Time: jt808.Time{Year: 26, Month: 12, Day: 20, Hour: 18},
	}
	if _, err := cam.dev.Send(jt808.MsgLocation, l.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	cam.synced(t, raw)

	body := []byte("\x00*getinfo:system#RTC:2026-12-20 18:00:00#GMT:+8:0*")
	if _, err := cam.dev.Send(msgSystemInfo, body); err != nil {
		t.Fatal(err)
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) > 0 }) {
		t.Fatal("a zone answer was left holding the report")
	}
	got := r.plat.all().Positions[0]
	if want := time.Date(2026, 12, 20, 18, 0, 0, 0, time.UTC); !got.OccurredAt.Equal(want) {
		t.Fatalf("report at %v, want %v in the default zone", got.OccurredAt, want)
	}
	if off, ok := clocks.Offset("2081107352"); ok {
		t.Fatalf("declared %v, want none", off)
	}
}
