// A recorder over a real socket: what the gateway answers to a registration, and what reaches
// the platform from the status, alarm and close that follow.
package howenlink

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/howen"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

type platform struct {
	mu      sync.Mutex
	batches []contract.Batch
}

func (p *platform) seen(match func(contract.Batch) bool) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, b := range p.batches {
		if match(b) {
			return true
		}
	}
	return false
}

func newRig(t *testing.T) (string, *platform) {
	t.Helper()
	plat := &platform{}
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		var b contract.Batch
		if err := json.NewDecoder(req.Body).Decode(&b); err == nil {
			plat.mu.Lock()
			plat.batches = append(plat.batches, b)
			plat.mu.Unlock()
		}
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
	srv := New(Options{
		Decoder: &decode.Decoder{Loc: time.UTC, Now: time.Now}, Sink: out,
		Allow:          &admit.Allowlist{Fixed: []string{"28081102"}},
		PreAuthTimeout: 5 * time.Second, SessionIdle: time.Minute, ActivityReport: time.Minute,
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })
	return l.Addr().String(), plat
}

func dial(t *testing.T, addr string) (net.Conn, *howen.FrameReader) {
	t.Helper()
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	return c, howen.NewFrameReader(c)
}

func send(t *testing.T, c net.Conn, typ howen.Type, v any) {
	t.Helper()
	var b []byte
	var err error
	if raw, ok := v.([]byte); ok {
		b, err = howen.AppendFrame(nil, typ, raw)
	} else {
		b, err = howen.AppendJSON(nil, typ, v)
	}
	if err == nil {
		_, err = c.Write(b)
	}
	if err != nil {
		t.Fatal(err)
	}
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatalf("never saw %s", what)
}

func TestRecorderSession(t *testing.T) {
	addr, plat := newRig(t)
	c, frames := dial(t, addr)

	send(t, c, howen.Register, howen.Registration{DeviceNumber: "28081102", Session: "s1"})
	for _, want := range []howen.Type{howen.RegisterAck, howen.StatusSubscribe, howen.AlarmSubscribe} {
		f, err := frames.Next()
		if err != nil {
			t.Fatal(err)
		}
		if f.Type != want {
			t.Fatalf("got %s, want %s", f.Type, want)
		}
		var body struct {
			Session string `json:"ss"`
		}
		if err := json.Unmarshal(f.Payload, &body); err != nil || body.Session != "s1" {
			t.Errorf("%s carries session %q, want the registration's", f.Type, body.Session)
		}
	}

	send(t, c, howen.Heartbeat, []byte{})
	if f, err := frames.Next(); err != nil || f.Type != howen.Heartbeat {
		t.Fatalf("heartbeat answered with %v %v", f.Type, err)
	}

	raw, err := os.ReadFile("../decode/testdata/howen/status-0x1041.bin")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.Write(raw); err != nil {
		t.Fatal(err)
	}
	body := `{"st":"2018-09-14 11:03:30","ec":"30_33","det":{"ch":"1"}}`
	alarm := append([]byte{2}, "s1"...)
	alarm = binary.LittleEndian.AppendUint32(alarm, uint32(len(body)))
	send(t, c, howen.AlarmData, append(alarm, body...))

	eventually(t, "the position and the fatigue alarm", func() bool {
		return plat.seen(func(b contract.Batch) bool { return len(b.Positions) > 0 }) &&
			plat.seen(func(b contract.Batch) bool {
				return len(b.Events) > 0 && b.Events[0].Type == "fatigue" && b.Events[0].Lat != nil
			})
	})

	eventually(t, "the session opened as a Howen one", func() bool {
		return plat.seen(func(b contract.Batch) bool {
			for _, e := range b.Log {
				if e.Event == "session.opened" && e.Protocol == "howen" {
					return true
				}
			}
			return false
		})
	})

	_ = c.Close()
	eventually(t, "the recorder going offline", func() bool {
		return plat.seen(func(b contract.Batch) bool {
			for _, h := range b.Health {
				if h.Online != nil && !*h.Online {
					return true
				}
			}
			return false
		})
	})
}

func TestUnlistedRecorderIsDropped(t *testing.T) {
	addr, plat := newRig(t)
	c, frames := dial(t, addr)
	send(t, c, howen.Register, howen.Registration{DeviceNumber: "99999999", Session: "s1"})
	if f, err := frames.Next(); err == nil {
		t.Fatalf("an unlisted recorder was answered with %s", f.Type)
	}
	time.Sleep(100 * time.Millisecond)
	if plat.seen(func(b contract.Batch) bool { return len(b.Health) > 0 }) {
		t.Error("an unlisted recorder was reported to the platform")
	}
}
