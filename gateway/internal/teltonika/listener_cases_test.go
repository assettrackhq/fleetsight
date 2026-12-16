package teltonika

import (
	"encoding/binary"
	"io"
	"net"
	"testing"

	tlt "github.com/assettrackhq/teltonika"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

func TestAnAllowedTrackersRecordReachesThePlatformAsALivePosition(t *testing.T) {
	const imei = "356307042441013"
	r := newRig(t, Options{})
	conn := r.tracker(t, imei)
	if n := send(t, conn, []tlt.Record{record(1_760_000_000_000)}); n != 1 {
		t.Fatalf("records acknowledged = %d, want 1", n)
	}
	if !r.plat.until(func(b contract.Batch) bool {
		opened := false
		for _, e := range b.Log {
			if e.Ident == imei && e.Event == "session.opened" && e.Protocol == "teltonika" {
				opened = true
			}
		}
		online := false
		for _, h := range b.Health {
			if h.Ident == imei && h.Online != nil && *h.Online {
				online = true
			}
		}
		return len(b.Positions) == 1 && opened && online
	}) {
		t.Fatalf("nothing reached the platform: %+v", r.plat.all())
	}
	p := r.plat.all().Positions[0]
	if p.Ident != imei || p.Kind != "live" {
		t.Fatalf("position = %+v, want %s live", p, imei)
	}
}

func sendCodec(t *testing.T, conn net.Conn, codec byte, recs []tlt.Record) uint32 {
	t.Helper()
	pkt := tlt.AppendAVL(nil, &tlt.AVL{Codec: codec, Records: recs})
	if _, err := conn.Write(pkt); err != nil {
		t.Fatalf("send AVL: %v", err)
	}
	var ack [4]byte
	if _, err := io.ReadFull(conn, ack[:]); err != nil {
		t.Fatalf("read ACK: %v", err)
	}
	return binary.BigEndian.Uint32(ack[:])
}

func TestCodec16RecordsReachThePlatformWithTwoByteIOIds(t *testing.T) {
	const imei = "356307042441013"
	r := newRig(t, Options{})
	conn := r.tracker(t, imei)
	rec := record(1_760_000_000_000)
	rec.Generation = 1
	rec.IOs = []tlt.IO{{ID: 239, Width: 1, Value: 1}, {ID: 1148, Width: 2, Value: 7}}
	if n := sendCodec(t, conn, tlt.Codec16, []tlt.Record{rec}); n != 1 {
		t.Fatalf("records acknowledged = %d, want 1", n)
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) == 1 }) {
		t.Fatalf("nothing reached the platform: %+v", r.plat.all())
	}
	p := r.plat.all().Positions[0]
	if p.Params["engine.ignition.status"] != true {
		t.Fatalf("engine.ignition.status = %v, want true", p.Params["engine.ignition.status"])
	}
	if v, ok := p.Params["teltonika.1148"].(float64); !ok || v != 7 {
		t.Fatalf("teltonika.1148 = %v (%T), want 7", p.Params["teltonika.1148"], p.Params["teltonika.1148"])
	}

	rb := newRig(t, Options{})
	connb := rb.tracker(t, imei)
	recA := record(1_760_000_000_000)
	recA.Generation = 1
	recB := record(1_760_000_001_000)
	recB.Generation = 1
	if n := sendCodec(t, connb, tlt.Codec16, []tlt.Record{recA, recB}); n != 2 {
		t.Fatalf("records acknowledged = %d, want 2", n)
	}
	if !rb.plat.until(func(b contract.Batch) bool { return len(b.Positions) == 2 }) {
		t.Fatalf("the batch did not arrive: %+v", rb.plat.all())
	}
	for _, p := range rb.plat.all().Positions {
		if p.Ident != imei || p.Kind != "batch" {
			t.Fatalf("position = %+v, want %s batch", p, imei)
		}
	}
}

func TestTwoRecordsInOnePacketArriveAsTwoBatchPositions(t *testing.T) {
	const imei = "356307042441013"
	r := newRig(t, Options{})
	conn := r.tracker(t, imei)
	recs := []tlt.Record{record(1_760_000_000_000), record(1_760_000_001_000)}
	if n := send(t, conn, recs); n != 2 {
		t.Fatalf("records acknowledged = %d, want 2", n)
	}
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Positions) == 2 }) {
		t.Fatalf("the batch did not arrive: %+v", r.plat.all())
	}
	for _, p := range r.plat.all().Positions {
		if p.Ident != imei || p.Kind != "batch" {
			t.Fatalf("position = %+v, want %s batch", p, imei)
		}
	}
	devs := r.srv.opts.Sessions.Devices()
	if len(devs) != 1 || devs[0].Protocol != "teltonika" || devs[0].Positions != 2 {
		t.Fatalf("the tracker is in the gateway's book with both records counted: %+v", devs)
	}
}

func TestATrackerNotOnTheAllowlistIsRefusedAndKnocks(t *testing.T) {
	const imei = "356307042441013"
	allow := &admit.Allowlist{Fixed: []string{"another"}}
	r := newRig(t, Options{Allow: allow})
	_, ack := r.handshake(t, imei)
	if ack != 0 {
		t.Fatalf("handshake answer = %d, want 0", ack)
	}
	found := false
	for _, k := range allow.Knocking() {
		if k.Ident == imei {
			found = true
		}
	}
	if !found {
		t.Fatalf("refused tracker missing from knocking: %+v", allow.Knocking())
	}
}

func TestAHangingUpTrackerLogsByDeviceAndGoesOffline(t *testing.T) {
	const imei = "356307042441013"
	r := newRig(t, Options{})
	conn := r.tracker(t, imei)
	_ = conn.Close()
	if !r.plat.until(func(b contract.Batch) bool {
		closed, offline := false, false
		for _, e := range b.Log {
			if e.Ident == imei && e.Event == "session.closed" && e.Reason == "by_device" {
				closed = true
			}
		}
		for _, h := range b.Health {
			if h.Ident == imei && h.Online != nil && !*h.Online {
				offline = true
			}
		}
		return closed && offline
	}) {
		t.Fatalf("the hangup did not reach the platform: %+v", r.plat.all())
	}
}

func TestAReconnectingTrackerLogsReplacedAndDoesNotGoOffline(t *testing.T) {
	const imei = "356307042441013"
	r := newRig(t, Options{})
	_ = r.tracker(t, imei)
	_ = r.tracker(t, imei)
	if !r.plat.until(func(b contract.Batch) bool {
		for _, e := range b.Log {
			if e.Ident == imei && e.Event == "session.closed" && e.Reason == "replaced" {
				return true
			}
		}
		return false
	}) {
		t.Fatalf("the replaced session was not logged: %+v", r.plat.all())
	}
	for _, h := range r.plat.all().Health {
		if h.Ident == imei && h.Online != nil && !*h.Online {
			t.Fatalf("a reconnect reported the tracker offline: %+v", h)
		}
	}
}
