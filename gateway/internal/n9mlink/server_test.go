// A recorder over a real socket: what the gateway answers to CONNECT and KEEPALIVE, and what
// reaches the platform from the binary position, telemetry and IO status that follow.
package n9mlink

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"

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

func (p *platform) positions() []contract.Position {
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []contract.Position
	for _, b := range p.batches {
		out = append(out, b.Positions...)
	}
	return out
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
		Allow:          &admit.Allowlist{Fixed: []string{"00D204C553"}},
		PreAuthTimeout: 5 * time.Second, SessionIdle: time.Minute, ActivityReport: time.Minute,
	})
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })
	return l.Addr().String(), plat
}

func dial(t *testing.T, addr string) (net.Conn, *n9m.FrameReader) {
	t.Helper()
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	return c, n9m.NewFrameReader(c)
}

func sendFrame(t *testing.T, c net.Conn, payload []byte) {
	t.Helper()
	frame, err := n9m.AppendFrame(nil, payload)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.Write(frame); err != nil {
		t.Fatal(err)
	}
}

func sendJSON(t *testing.T, c net.Conn, payload string) {
	t.Helper()
	sendFrame(t, c, []byte(payload))
}

func readJSON(t *testing.T, frames *n9m.FrameReader) map[string]any {
	t.Helper()
	payload, err := frames.Next()
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	if err := json.Unmarshal(payload, &out); err != nil {
		t.Fatalf("answer %q: %v", payload, err)
	}
	return out
}

func sample(t *testing.T, name string) []byte {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "testdata", "n9m", name))
	if err != nil {
		t.Fatal(err)
	}
	return []byte(strings.TrimSpace(string(raw)))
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

func binaryFrames(t *testing.T) [][]byte {
	t.Helper()
	lines := strings.Split(string(sample(t, "position-binary.hex")), "\n")
	var out [][]byte
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) != 2 {
			t.Fatalf("sample %q", line)
		}
		b, err := hex.DecodeString(fields[0] + fields[1])
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, b)
	}
	return out
}

func TestRecorderSession(t *testing.T) {
	addr, plat := newRig(t)
	c, frames := dial(t, addr)

	sendJSON(t, c, `{"MODULE":"CERTIFICATE","OPERATION":"CONNECT","PARAMETER":{"DSNO":"00D204C553","CHANNEL":4,"PRO":"1.0.6"},"SESSION":"s1"}`)
	ack := readJSON(t, frames)
	if ack["MODULE"] != "CERTIFICATE" || ack["OPERATION"] != "CONNECT" || ack["SESSION"] != "s1" {
		t.Fatalf("connect ack: %v", ack)
	}

	sendJSON(t, c, string(sample(t, "keepalive.json")))
	ack = readJSON(t, frames)
	if ack["MODULE"] != "CERTIFICATE" || ack["OPERATION"] != "KEEPALIVE" {
		t.Fatalf("keepalive ack: %v", ack)
	}

	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the binary position", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 && p.AltitudeM == 1209 && p.Params["position.valid"] == true {
				return true
			}
		}
		return false
	})

	sendFrame(t, c, sample(t, "telemetry-02.json"))
	ack = readJSON(t, frames)
	if ack["TASKID"] != "network_task_1739870362398528" || ack["STATUS"] != float64(0) {
		t.Fatalf("telemetry ack: %v", ack)
	}
	sendFrame(t, c, sample(t, "io-status.json"))
	eventually(t, "the telemetry params on the next position", func() bool {
		for _, p := range plat.positions() {
			if p.Params["external.powersource.voltage"] == float64(1240) &&
				p.Params["device.temperature"] == float64(3700) &&
				p.Params["engine.ignition.status"] == true &&
				p.Params["video.channel.bitmask"] == float64(15) &&
				p.Params["camera.status"] == float64(12) {
				return true
			}
		}
		return false
	})
	// The next position carries none of the telemetry's one-shot params.
	if _, err := c.Write(binary[1]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "a second position without the telemetry params", func() bool {
		n := 0
		var last contract.Position
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 {
				n++
				last = p
			}
		}
		_, voltage := last.Params["external.powersource.voltage"]
		return n >= 3 && !voltage
	})
}

func TestUnlistedRecorderIsDropped(t *testing.T) {
	addr, plat := newRig(t)
	c, frames := dial(t, addr)
	sendJSON(t, c, `{"MODULE":"CERTIFICATE","OPERATION":"CONNECT","PARAMETER":{"DSNO":"9999999999"},"SESSION":"s1"}`)
	if payload, err := frames.Next(); err == nil {
		t.Fatalf("an unlisted recorder was answered with %s", payload)
	}
	time.Sleep(100 * time.Millisecond)
	if plat.seen(func(b contract.Batch) bool { return len(b.Health) > 0 }) {
		t.Error("an unlisted recorder was reported to the platform")
	}
}
