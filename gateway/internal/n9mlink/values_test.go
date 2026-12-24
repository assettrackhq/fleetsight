// Inputs and modem state from N9M reports wait on the link and ride on the next position,
// or stay on the report's own position; an offline modem is logged once and stored nowhere.
package n9mlink

import (
	"context"
	"log/slog"
	"net"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/n9m"
	"github.com/assettrackhq/routly/gateway/internal/clock"
)

type capturedLog struct {
	level   slog.Level
	msg     string
	ident   string
	channel int
}

type logCapture struct {
	mu      sync.Mutex
	records []capturedLog
}

func (c *logCapture) Enabled(context.Context, slog.Level) bool { return true }

func (c *logCapture) Handle(_ context.Context, r slog.Record) error {
	rec := capturedLog{level: r.Level, msg: r.Message}
	r.Attrs(func(a slog.Attr) bool {
		switch a.Key {
		case "ident":
			rec.ident = a.Value.String()
		case "channel":
			rec.channel = int(a.Value.Int64())
		}
		return true
	})
	c.mu.Lock()
	c.records = append(c.records, rec)
	c.mu.Unlock()
	return nil
}

func (c *logCapture) WithAttrs([]slog.Attr) slog.Handler { return c }
func (c *logCapture) WithGroup(string) slog.Handler      { return c }

func (c *logCapture) matching(msg string) []capturedLog {
	c.mu.Lock()
	defer c.mu.Unlock()
	var out []capturedLog
	for _, r := range c.records {
		if r.msg == msg {
			out = append(out, r)
		}
	}
	return out
}

func connectTestRecorder(t *testing.T, addr string) (net.Conn, *n9m.FrameReader) {
	t.Helper()
	c, frames := dial(t, addr)
	sendJSON(t, c, `{"MODULE":"CERTIFICATE","OPERATION":"CONNECT","PARAMETER":{"DSNO":"00D204C553","CHANNEL":4,"PRO":"1.0.6"},"SESSION":"s1"}`)
	if ack := readJSON(t, frames); ack["OPERATION"] != "CONNECT" {
		t.Fatalf("connect ack %v", ack)
	}
	if config := readJSON(t, frames); config["OPERATION"] != "GET" {
		t.Fatalf("channel config request %v", config)
	}
	if arConfig := readJSON(t, frames); arConfig["OPERATION"] != "GET" {
		t.Fatalf("AR config request %v", arConfig)
	}
	return c, frames
}

func TestN9MInputsWaitForNextPosition(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	sendFrame(t, c, sample(t, "io-status-info.json"))
	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the inputs on the next position", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 &&
				p.Params["din.1"] == float64(1) &&
				p.Params["din.2"] == float64(1) &&
				p.Params["din.3"] == float64(0) &&
				len(p.Params) == 4 {
				return true
			}
		}
		return false
	})

	if _, err := c.Write(binary[1]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "a second position without the inputs", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 {
				if _, ok := p.Params["din.1"]; !ok {
					return true
				}
			}
		}
		return false
	})
}

func TestN9MInputsWithPositionStayOnIt(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	sendJSON(t, c, `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUSINFO","PARAMETER":{"ACC":{"A":1},"P":{"C":9940,"H":1209,"J":"151.209290","S":0,"T":"20261219173420","V":0,"W":"-33.868820"},"IO":[{"NAME":"Sensor1","NSER":"S1","S":1,"SNO":1,"U":19}]},"SESSION":"s1"}`)
	eventually(t, "the inputs on the report's position", func() bool {
		for _, p := range plat.positions() {
			if p.Lat == -33.868820 && p.Lon == 151.209290 &&
				p.Params["din.1"] == float64(1) &&
				p.Params["position.valid"] == true &&
				p.Params["engine.ignition.status"] == true &&
				len(p.Params) == 3 {
				return true
			}
		}
		return false
	})
}

func TestN9MModemStateRidesOnNextPosition(t *testing.T) {
	t.Parallel()
	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	sendFrame(t, c, sample(t, "dev-info-change-wlm.json"))
	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the modem state on the next position", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 &&
				p.Params["gsm.signal.level"] == float64(4) &&
				p.Params["gsm.sim.iccid"] == "8900000000000000001F" &&
				p.Params["device.imei"] == "860000000000001" &&
				p.Params["gsm.sim.imsi"] == "001010000000001" &&
				len(p.Params) == 5 {
				return true
			}
		}
		return false
	})

	if _, err := c.Write(binary[1]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "a second position without the modem state", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 {
				if _, ok := p.Params["gsm.signal.level"]; !ok {
					return true
				}
			}
		}
		return false
	})
}

func TestN9MOfflineModemLogsOnceAndStoresNothing(t *testing.T) {
	capture := &logCapture{}
	old := slog.Default()
	slog.SetDefault(slog.New(capture))
	t.Cleanup(func() { slog.SetDefault(old) })

	addr, plat, _ := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	sendFrame(t, c, sample(t, "dev-info-change-wlm-down.json"))
	sendFrame(t, c, sample(t, "dev-info-change-wlm-down.json"))
	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the position after the offline reports", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 {
				if _, ok := p.Params["gsm.signal.level"]; ok {
					return false
				}
				return len(p.Params) == 1
			}
		}
		return false
	})

	logs := capture.matching("recorder reports its modem offline")
	if len(logs) != 1 {
		t.Fatalf("offline modem logs: %+v", logs)
	}
	if logs[0].level != slog.LevelInfo || logs[0].ident != "00D204C553" {
		t.Fatalf("offline modem log: %+v", logs[0])
	}
}

func TestN9MDevInfoChangeWithoutWLMIsUnchanged(t *testing.T) {
	t.Parallel()
	addr, plat, raw := newRig(t)
	c, _ := connectTestRecorder(t, addr)

	sendFrame(t, c, sample(t, "dev-info-change.json"))
	binary := binaryFrames(t)
	if _, err := c.Write(binary[0]); err != nil {
		t.Fatal(err)
	}
	eventually(t, "a position after the non-WLM report", func() bool {
		for _, p := range plat.positions() {
			if p.HeadingDeg == 99 {
				return len(p.Params) == 1
			}
		}
		return false
	})

	seen := raw.Seen()
	if len(seen) != 1 || seen[0].Kind != "message" || seen[0].Ident != "00D204C553" {
		t.Fatalf("non-WLM report raw log: %+v", seen)
	}
}

func TestN9MStatusWhileHoldingStaysInOrder(t *testing.T) {
	for _, known := range []bool{true, false} {
		t.Run("known="+map[bool]string{true: "yes", false: "no"}[known], func(t *testing.T) {
			old := zoneWait
			zoneWait = 2 * time.Second
			t.Cleanup(func() { zoneWait = old })
			clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
			books, err := clock.Open("")
			if err != nil {
				t.Fatal(err)
			}
			if known {
				books.Declare("00D204C553", 3*time.Hour)
			}
			addr, plat, _, _ := newRigAt(t, clk.now, books)
			c, frames := connectTestRecorder(t, addr)
			sendJSON(t, c, syntheticIOPositionFrame("20261223150000", 1))
			sendJSON(t, c, `{"MODULE":"DEVEMM","OPERATION":"UPDATEIOSTATUSINFO","PARAMETER":{"ACC":{"A":0},"IO":[{"NAME":"Sensor1","NSER":"S1","S":1,"SNO":1}],"TIMESTAMP":1797698677},"SESSION":"s1"}`)
			sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
			sendJSON(t, c, string(sample(t, "keepalive.json")))
			if ack := readJSON(t, frames); ack["OPERATION"] != "KEEPALIVE" {
				t.Fatalf("sync keepalive got %v", ack)
			}
			if _, err := c.Write(syntheticBinaryPositionFrame("20261223145900")); err != nil {
				t.Fatal(err)
			}
			got := waitPositions(t, plat, 2)
			if got[0].Params["engine.ignition.status"] != true {
				t.Fatalf("first position ignition %v, want true", got[0].Params["engine.ignition.status"])
			}
			if got[1].Params["engine.ignition.status"] != false {
				t.Fatalf("second position ignition %v, want false from the status report", got[1].Params["engine.ignition.status"])
			}
		})
	}
}

func TestN9MHeldTelemetryModemAndAckStayInOrder(t *testing.T) {
	old := zoneWait
	zoneWait = 2 * time.Second
	t.Cleanup(func() { zoneWait = old })
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	c, frames := connectTestRecorder(t, addr)
	sendJSON(t, c, syntheticIOPositionFrame("20261223150000", 1))
	sendFrame(t, c, sample(t, "telemetry-02.json"))
	if ack := readJSON(t, frames); ack["TASKID"] != "network_task_1739870362398528" {
		t.Fatalf("telemetry was not acknowledged at once: %v", ack)
	}
	sendFrame(t, c, sample(t, "dev-info-change-wlm.json"))
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	sendJSON(t, c, string(sample(t, "keepalive.json")))
	if ack := readJSON(t, frames); ack["OPERATION"] != "KEEPALIVE" {
		t.Fatalf("telemetry acknowledged again on release: %v", ack)
	}
	if _, err := c.Write(syntheticBinaryPositionFrame("20261223145900")); err != nil {
		t.Fatal(err)
	}
	got := waitPositions(t, plat, 2)
	if _, ok := got[0].Params["external.powersource.voltage"]; ok {
		t.Fatalf("telemetry after the first position landed on it: %+v", got[0].Params)
	}
	if _, ok := got[0].Params["gsm.signal.level"]; ok {
		t.Fatalf("modem after the first position landed on it: %+v", got[0].Params)
	}
	if got[1].Params["external.powersource.voltage"] != float64(1240) ||
		got[1].Params["device.temperature"] != float64(3700) ||
		got[1].Params["gsm.signal.level"] != float64(4) {
		t.Fatalf("telemetry and modem did not stay for the next position: %+v", got[1].Params)
	}
}
