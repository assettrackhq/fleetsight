package ingest

import (
	"net"
	"testing"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// closedByServer reports whether the server hangs up on c within wait.
func closedByServer(c net.Conn, wait time.Duration) bool {
	_ = c.SetReadDeadline(time.Now().Add(wait))
	_, err := c.Read(make([]byte, 1))
	ne, timedOut := err.(net.Error)
	return err != nil && !(timedOut && ne.Timeout())
}

func dial(t *testing.T, addr string) net.Conn {
	t.Helper()
	c, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	return c
}

func TestASocketThatNeverIdentifiesIsClosedButAnAdmittedCameraStays(t *testing.T) {
	r := newRig(t, Options{PreAuthTimeout: 200 * time.Millisecond})
	silent := dial(t, r.addr)
	r.camera(t, "869951030000001")

	if !closedByServer(silent, 2*time.Second) {
		t.Fatal("a socket that sent nothing was still open after the pre-auth timeout")
	}
	time.Sleep(300 * time.Millisecond)
	if len(r.srv.Sessions().Devices()) != 1 {
		t.Fatalf("an admitted camera was dropped by the pre-auth timeout: %v", r.srv.Sessions().Devices())
	}
}

func TestSocketsPastTheCapsAreRefusedAndTheSlotComesBack(t *testing.T) {
	r := newRig(t, Options{MaxConnsPerIP: 2})
	a, b := dial(t, r.addr), dial(t, r.addr)
	c := dial(t, r.addr)
	if !closedByServer(c, time.Second) {
		t.Fatal("a third socket from one address was accepted past the per-address cap")
	}
	if closedByServer(a, 100*time.Millisecond) || closedByServer(b, 100*time.Millisecond) {
		t.Fatal("a socket inside the cap was closed")
	}
	_ = a.Close()
	time.Sleep(100 * time.Millisecond)
	d := dial(t, r.addr)
	if closedByServer(d, 200*time.Millisecond) {
		t.Fatal("the slot a closed socket held was not given back")
	}

	r2 := newRig(t, Options{MaxConns: 1})
	first := dial(t, r2.addr)
	second := dial(t, r2.addr)
	if !closedByServer(second, time.Second) || closedByServer(first, 100*time.Millisecond) {
		t.Fatal("the total cap did not hold")
	}
}

func TestClosingTheServerDoesNotReportItsCamerasOffline(t *testing.T) {
	r := newRig(t, Options{})
	r.camera(t, "869951030000001")
	if !r.plat.until(func(b contract.Batch) bool { return len(b.Health) > 0 }) {
		t.Fatal("the camera never went online")
	}
	_ = r.srv.Close()
	time.Sleep(300 * time.Millisecond)
	for _, h := range r.plat.all().Health {
		if h.Online != nil && !*h.Online {
			t.Fatalf("a shutdown reported %s offline", h.Ident)
		}
	}
}

func TestAClosedSocketStillReportsItsCameraOffline(t *testing.T) {
	r := newRig(t, Options{})
	dev := r.camera(t, "869951030000002")
	_ = dev.Close()
	if !r.plat.until(func(b contract.Batch) bool {
		for _, h := range b.Health {
			if h.Online != nil && !*h.Online {
				return true
			}
		}
		return false
	}) {
		t.Fatal("a camera that hung up was not reported offline")
	}
}
