package ingest

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/server"
	"github.com/assettrackhq/jt808/terminal"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
	"github.com/assettrackhq/fleetsight/gateway/internal/pull"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

type platform struct {
	mu      sync.Mutex
	batches []contract.Batch
}

func (p *platform) all() (out contract.Batch) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, b := range p.batches {
		out.Positions = append(out.Positions, b.Positions...)
		out.Events = append(out.Events, b.Events...)
		out.Health = append(out.Health, b.Health...)
		out.Media = append(out.Media, b.Media...)
		out.Log = append(out.Log, b.Log...)
	}
	return out
}

// until polls the platform's view until it holds, for as long as an assertion about
// something that happens needs, and reports whether it did.
func (p *platform) until(cond func(contract.Batch) bool) bool {
	for range 150 {
		if cond(p.all()) {
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}

type shelf struct {
	mu   sync.Mutex
	keys []string
}

func (s *shelf) Put(key string, _ []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.keys = append(s.keys, key)
	return nil
}

func (s *shelf) PutStream(string, io.Reader) (int64, error) { return 0, nil }

type rig struct {
	addr  string
	srv   *Server
	plat  *platform
	store *shelf
}

func newRig(t *testing.T, o Options) *rig {
	t.Helper()
	r := &rig{plat: &platform{}, store: &shelf{}}
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		var b contract.Batch
		if err := json.NewDecoder(req.Body).Decode(&b); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		r.plat.mu.Lock()
		r.plat.batches = append(r.plat.batches, b)
		r.plat.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(ts.Close)

	out := sink.New(sink.Options{URL: ts.URL, Interval: 20 * time.Millisecond})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go out.Run(ctx)

	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	r.addr = l.Addr().String()
	if o.SessionIdle == 0 {
		o.SessionIdle = 10 * time.Minute
	}
	if o.ActivityReport == 0 {
		o.ActivityReport = time.Minute
	}
	o.Decoder = &decode.Decoder{Loc: time.UTC, Now: time.Now}
	o.Sink = out
	o.Store = r.store
	r.srv = New(o)
	go func() { _ = r.srv.Serve(l) }()
	t.Cleanup(func() { _ = r.srv.Close() })
	return r
}

func (r *rig) camera(t *testing.T, ident string) *terminal.Client {
	t.Helper()
	dev, err := terminal.Dial(r.addr, ident, jt808.V2019)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dev.Close() })
	code, err := dev.Register(jt808.Register{Manufacturer: "BSJ", Model: "JC400"}, 3*time.Second)
	if err != nil {
		t.Fatalf("register %s: %v", ident, err)
	}
	settle()
	if err := dev.Auth(code); err != nil {
		t.Fatalf("auth %s: %v", ident, err)
	}
	return dev
}

// settle lets the channel query that online() starts finish writing before the camera's
// next message is read: the library's identify writes the session's version and number
// without the lock send reads them under, which -race reports on a camera that does not
// pause between registering and authenticating.
func settle() { time.Sleep(50 * time.Millisecond) }

func fix(sec int, alarm uint32) jt808.Location {
	return jt808.Location{
		Alarm: alarm, Status: 0b11, Lat: 59329300, Lon: 18068600, Speed: 300,
		Time: jt808.Time{Year: 26, Month: 9, Day: 19, Hour: 20, Minute: 0, Second: uint8(sec)},
	}
}

const sosBit = 1 << jt808.AlarmEmergency

// closed reports whether the platform side hung up on the camera within the wait.
func closed(dev *terminal.Client, within time.Duration) bool {
	done := make(chan struct{})
	go func() {
		for {
			if m, err := dev.Read(); m == nil || err != nil {
				close(done)
				return
			}
		}
	}()
	select {
	case <-done:
		return true
	case <-time.After(within):
		return false
	}
}

// A session is admitted under the number it opened with. The library renames it whenever a
// later header carries another number, and that number never met the allowlist.
func TestASessionThatTakesAnotherNumberIsClosed(t *testing.T) {
	r := newRig(t, Options{Allow: &admit.Allowlist{Fixed: []string{"1001"}}})
	conn, err := net.Dial("tcp", r.addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	dev := terminal.New(conn, "1001", jt808.V2019)
	code, err := dev.Register(jt808.Register{Manufacturer: "BSJ", Model: "JC400"}, 3*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	settle()
	if err := dev.Auth(code); err != nil {
		t.Fatal(err)
	}
	imposter := terminal.New(conn, "2002", jt808.V2019)

	loc := fix(1, 0)
	if _, err := imposter.Send(jt808.MsgLocation, loc.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	if !closed(dev, 2*time.Second) {
		t.Fatal("the session kept running under a number that was never admitted")
	}
	for _, p := range r.plat.all().Positions {
		if p.Ident == "2002" {
			t.Fatalf("a position was accepted for a number the allowlist never saw: %+v", p)
		}
	}
}

// A backlog is read against the alarm word of the report before it, item by item, so a
// button held across the buffered reports is one SOS at the point it went down.
func TestAnSOSInABacklogIsRaisedOnItsRisingEdge(t *testing.T) {
	r := newRig(t, Options{})
	dev := r.camera(t, "1001")

	batch := jt808.Batch{Stored: 1, Items: []jt808.Location{fix(1, 0), fix(2, sosBit), fix(3, sosBit), fix(4, 0), fix(5, sosBit)}}
	if _, err := dev.Send(jt808.MsgLocationBatch, batch.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) == 5 }) {
		t.Fatalf("the backlog did not arrive: %+v", r.plat.all())
	}
	sos := 0
	for _, e := range r.plat.all().Events {
		if e.Type == "sos" {
			sos++
		}
	}
	if sos != 2 {
		t.Fatalf("want two presses in the backlog, got %d events: %+v", sos, r.plat.all().Events)
	}
}

// The backlog is older than the live state, so reading it must not move the live alarm
// word: an SOS still held in the next live report is not a second press.
func TestABacklogDoesNotMoveTheLiveAlarmWord(t *testing.T) {
	r := newRig(t, Options{})
	dev := r.camera(t, "1001")

	live := fix(10, sosBit)
	if _, err := dev.Send(jt808.MsgLocation, live.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	batch := jt808.Batch{Stored: 1, Items: []jt808.Location{fix(1, 0)}}
	if _, err := dev.Send(jt808.MsgLocationBatch, batch.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	live = fix(11, sosBit)
	if _, err := dev.Send(jt808.MsgLocation, live.AppendBody(nil)); err != nil {
		t.Fatal(err)
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) == 3 }) {
		t.Fatalf("reports did not arrive: %+v", r.plat.all())
	}
	if n := len(r.plat.all().Events); n != 1 {
		t.Fatalf("one press held through a backlog is one event, got %d: %+v", n, r.plat.all().Events)
	}
}

func TestACardPullIsForgottenWhenItSucceeds(t *testing.T) {
	pulls := pull.New(nil)
	pulls.Add(pull.Pull{ID: "req-1", Ident: "1001", Serial: 77, Acked: true})
	pulls.Add(pull.Pull{ID: "req-2", Ident: "1001", Serial: 78, Acked: true})
	r := newRig(t, Options{Pulls: pulls})
	dev := r.camera(t, "1001")

	for _, c := range []struct {
		serial uint16
		result uint8
	}{{77, 0}, {78, 1}} {
		if _, err := dev.Send(jt808.MsgFTPUploadDone, jt808.FTPUploadDone{Serial: c.serial, Result: c.result}.AppendBody(nil)); err != nil {
			t.Fatal(err)
		}
	}
	if !r.plat.until(func(contract.Batch) bool {
		_, a := pulls.Get("req-1")
		_, b := pulls.Get("req-2")
		return !a && !b
	}) {
		t.Fatal("a finished pull stayed in the register")
	}
}

// A camera that dials in again before the old socket is noticed has already said it is
// online. The old session's close must not tell the platform it went away.
func TestAnOldSessionClosingAfterAReconnectIsNotOffline(t *testing.T) {
	r := newRig(t, Options{})
	first := r.camera(t, "1001")
	second := r.camera(t, "1001")

	if !closed(first, 2*time.Second) {
		t.Fatal("the library kept the replaced session open")
	}
	time.Sleep(200 * time.Millisecond)
	for _, h := range r.plat.all().Health {
		if h.Online != nil && !*h.Online {
			t.Fatalf("the replaced session reported the camera offline: %+v", h)
		}
	}
	if got := r.srv.Devices(); len(got) != 1 || got[0].Ident != "1001" {
		t.Fatalf("the old session's closing removed the record of the new one: %+v", got)
	}

	_ = second.Close()
	if !r.plat.until(func(b contract.Batch) bool {
		for _, h := range b.Health {
			if h.Ident == "1001" && h.Online != nil && !*h.Online {
				return true
			}
		}
		return false
	}) {
		t.Fatal("the camera that really left was never reported offline")
	}
}

// The decision to report offline is taken under the device table's lock, whatever the
// registry said a moment before.
func TestForgetOnlyAnswersForTheSessionThatOwnsTheRecord(t *testing.T) {
	s := &Server{devices: map[string]*Device{}}
	oldSess, newSess := new(server.Session), new(server.Session)

	s.devices["1001"] = &Device{Ident: "1001", sess: newSess}
	if s.forget("1001", oldSess) {
		t.Fatal("the old session was allowed to report a reconnected camera offline")
	}
	if s.devices["1001"] == nil {
		t.Fatal("the old session removed the new session's record")
	}
	if !s.forget("1001", newSess) || s.devices["1001"] != nil {
		t.Fatal("the owning session must remove its record and report offline")
	}
	if !s.forget("1001", oldSess) {
		t.Fatal("a session with no record is offline")
	}
}

// A refused camera is answered "no such terminal" and then hung up on at its first message;
// it does not get to stay connected and silent.
func TestARefusedCameraIsDisconnected(t *testing.T) {
	r := newRig(t, Options{Allow: &admit.Allowlist{Fixed: []string{"1001"}}})
	dev, err := terminal.Dial(r.addr, "9999", jt808.V2019)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dev.Close() })
	_, _ = dev.Register(jt808.Register{Manufacturer: "BSJ", Model: "JC400"}, 2*time.Second)

	if !closed(dev, 2*time.Second) {
		t.Fatal("a refused camera kept its socket")
	}
	if n := len(r.srv.Knocking()); n != 1 {
		t.Fatalf("the refusal should be on the knocking list, got %d", n)
	}
}

// The camera's file counter restarts on a reboot, so the id alone is not a name.
func TestAPushedFileIsNamedByItsTimeAsWellAsItsID(t *testing.T) {
	r := newRig(t, Options{})
	dev := r.camera(t, "1001")

	for _, sec := range []int{1, 2} {
		up := jt808.Multimedia{ID: 5, Kind: 0, Format: 0, Position: fix(sec, 0), Data: []byte{0xff, 0xd8}}
		if _, err := dev.Send(jt808.MsgMultimedia, up.AppendBody(nil)); err != nil {
			t.Fatal(err)
		}
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Media) == 2 }) {
		t.Fatalf("both pictures should have been announced: %+v", r.plat.all().Media)
	}
	m := r.plat.all().Media
	if m[0].Key == m[1].Key || m[0].StorageKey == m[1].StorageKey {
		t.Fatalf("two pictures with one id share a key: %+v", m)
	}
}

// In open mode any number is welcome, so a number that has gone must not stay in memory.
func TestADisconnectedCameraLeavesTheDeviceTable(t *testing.T) {
	r := newRig(t, Options{})
	a := r.camera(t, "1001")
	b := r.camera(t, "1002")
	if n := len(r.srv.Devices()); n != 2 {
		t.Fatalf("want two devices online, got %d", n)
	}

	_ = a.Close()
	deadline := time.Now().Add(2 * time.Second)
	for len(r.srv.Devices()) != 1 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	got := r.srv.Devices()
	if len(got) != 1 || got[0].Ident != "1002" {
		t.Fatalf("a camera that left is still remembered: %+v", got)
	}

	// A late message from the closed session must not bring the entry back.
	r.srv.touch("1001", 1, 0)
	if n := len(r.srv.Devices()); n != 1 {
		t.Fatalf("touch resurrected a device: %d", n)
	}
	_ = b.Close()
}

// The meter learns which camera a socket is from the session, so what it moved from the
// first registration byte on is that camera's, and a refused number's is nobody's.
func TestACameraSocketIsMeteredUnderItsIdent(t *testing.T) {
	traffic := meter.Open("", nil)
	r := newRig(t, Options{Allow: &admit.Allowlist{Fixed: []string{"1001"}}, Meter: traffic})
	r.camera(t, "1001")
	refused, err := terminal.Dial(r.addr, "2002", jt808.V2019)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = refused.Close() })
	_, _ = refused.Register(jt808.Register{Manufacturer: "BSJ", Model: "JC400"}, 3*time.Second)

	got := traffic.Flush()
	if len(got) != 1 || got[0].Ident != "1001" || got[0].Bytes < 40 {
		t.Fatalf("usage = %+v, want one row for 1001 covering register, answer and auth", got)
	}
}

// A camera that asks the time gets UTC in 0x8004, not a general reply that tells it nothing.
func TestATimeQueryIsAnsweredWithUTC(t *testing.T) {
	r := newRig(t, Options{})
	dev := r.camera(t, "2081107352")
	if _, err := dev.Send(msgQueryTime, nil); err != nil {
		t.Fatal(err)
	}
	got := make(chan *jt808.Message, 8)
	go func() {
		for {
			m, err := dev.Read()
			if err != nil {
				close(got)
				return
			}
			// Read reuses one message, so the next frame would overwrite this one under the test.
			got <- &jt808.Message{Header: m.Header, Body: append([]byte(nil), m.Body...)}
		}
	}()
	deadline := time.After(3 * time.Second)
	for {
		select {
		case m, ok := <-got:
			if !ok {
				t.Fatal("connection closed before the time came")
			}
			if m.Header.ID == jt808.MsgPlatformReply {
				var g jt808.GeneralReply
				if g.Decode(m.Body) == nil && g.ID == msgQueryTime {
					t.Fatal("the time query got a general reply")
				}
				continue
			}
			if m.Header.ID != msgServerTime {
				continue
			}
			if len(m.Body) != 6 {
				t.Fatalf("body %x", m.Body)
			}
			var bcd [6]int
			for i, b := range m.Body {
				bcd[i] = int(b>>4)*10 + int(b&0x0f)
			}
			at := time.Date(2000+bcd[0], time.Month(bcd[1]), bcd[2], bcd[3], bcd[4], bcd[5], 0, time.UTC)
			if d := time.Since(at); d < -2*time.Second || d > 2*time.Second {
				t.Fatalf("answered %v, %v from now in UTC", at, d)
			}
			return
		case <-deadline:
			t.Fatal("no 0x8004 within 3s")
		}
	}
}
