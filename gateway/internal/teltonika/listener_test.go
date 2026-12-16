package teltonika

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	tlt "github.com/assettrackhq/teltonika"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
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

type rig struct {
	addr string
	srv  *Listener
	plat *platform
}

func newRig(t *testing.T, o Options) *rig {
	t.Helper()
	r := &rig{plat: &platform{}}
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
	o.Sink = out
	r.srv = New(o)
	go func() { _ = r.srv.Serve(l) }()
	t.Cleanup(func() { _ = r.srv.Close() })
	return r
}

// handshake dials and sends the IMEI, returning the connection and the one-byte answer.
func (r *rig) handshake(t *testing.T, imei string) (net.Conn, byte) {
	t.Helper()
	conn, err := net.Dial("tcp", r.addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	if _, err := conn.Write(append([]byte{0x00, 0x0F}, []byte(imei)...)); err != nil {
		t.Fatalf("handshake %s: %v", imei, err)
	}
	var ack [1]byte
	if _, err := io.ReadFull(conn, ack[:]); err != nil {
		t.Fatalf("handshake %s: %v", imei, err)
	}
	return conn, ack[0]
}

func (r *rig) tracker(t *testing.T, imei string) net.Conn {
	t.Helper()
	conn, ack := r.handshake(t, imei)
	if ack != 1 {
		t.Fatalf("tracker %s refused", imei)
	}
	return conn
}

func send(t *testing.T, conn net.Conn, recs []tlt.Record) uint32 {
	t.Helper()
	pkt := tlt.AppendAVL(nil, &tlt.AVL{Codec: tlt.Codec8E, Records: recs})
	if _, err := conn.Write(pkt); err != nil {
		t.Fatalf("send AVL: %v", err)
	}
	var ack [4]byte
	if _, err := io.ReadFull(conn, ack[:]); err != nil {
		t.Fatalf("read ACK: %v", err)
	}
	return binary.BigEndian.Uint32(ack[:])
}

func record(ms int64) tlt.Record {
	return tlt.Record{
		Timestamp: uint64(ms),
		GPS:       tlt.GPS{Longitude: 376166667, Latitude: 557500000, Satellites: 8, Speed: 40},
		IOs:       []tlt.IO{{ID: 239, Width: 1, Value: 1}},
	}
}
