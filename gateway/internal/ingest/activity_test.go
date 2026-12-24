package ingest

import (
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/contract"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

// activity is the reports that carry a camera's last traffic without saying it came online.
func activity(b contract.Batch) (out []contract.Health) {
	for _, h := range b.Health {
		if h.LastActiveAt != nil && h.Online == nil {
			out = append(out, h)
		}
	}
	return out
}

func (r *rig) lastSeen(ident string) time.Time {
	for _, d := range r.srv.Sessions().Devices() {
		if d.Ident == ident {
			return d.LastSeen
		}
	}
	return time.Time{}
}

// A parked camera says nothing but heartbeats, and those are what show it is there.
func TestHeartbeatsAreActivityReportedOncePerInterval(t *testing.T) {
	t.Parallel()
	c := &clock{t: time.Date(2026, 9, 19, 20, 0, 0, 0, time.UTC)}
	r := newRig(t, Options{Now: c.now})
	dev := r.camera(t, "1001")
	start := c.now()

	if !r.plat.until(func(b contract.Batch) bool {
		for _, h := range b.Health {
			if h.Online != nil && *h.Online {
				return h.LastActiveAt != nil && h.LastActiveAt.Equal(start)
			}
		}
		return false
	}) {
		t.Fatalf("online report without lastActiveAt: %+v", r.plat.all().Health)
	}

	c.add(61 * time.Second)
	if err := dev.Heartbeat(); err != nil {
		t.Fatal(err)
	}
	want := c.now()
	if !r.plat.until(func(b contract.Batch) bool { return len(activity(b)) == 1 }) {
		t.Fatalf("a heartbeat after the interval was not reported: %+v", r.plat.all().Health)
	}
	if got := activity(r.plat.all())[0]; !got.LastActiveAt.Equal(want) || got.Ident != "1001" {
		t.Fatalf("activity report = %+v, want lastActiveAt %v", got, want)
	}
	if !r.lastSeen("1001").Equal(want) {
		t.Fatalf("lastSeen = %v, want %v", r.lastSeen("1001"), want)
	}

	c.add(30 * time.Second)
	if err := dev.Heartbeat(); err != nil {
		t.Fatal(err)
	}
	later := c.now()
	deadline := time.Now().Add(2 * time.Second)
	for !r.lastSeen("1001").Equal(later) && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !r.lastSeen("1001").Equal(later) {
		t.Fatalf("a heartbeat inside the interval did not move lastSeen: %v", r.lastSeen("1001"))
	}
	time.Sleep(100 * time.Millisecond)
	if n := len(activity(r.plat.all())); n != 1 {
		t.Fatalf("a heartbeat inside the interval was reported: %d reports", n)
	}
}

// A session with no traffic is closed, so an open session is a camera that is there.
func TestASilentSessionIsClosedAndReportedOffline(t *testing.T) {
	t.Parallel()
	r := newRig(t, Options{SessionIdle: 300 * time.Millisecond})
	dev := r.camera(t, "1001")
	if !closed(dev, 3*time.Second) {
		t.Fatal("a session with no traffic past the idle timeout stayed open")
	}
	if !r.plat.until(func(b contract.Batch) bool {
		for _, h := range b.Health {
			if h.Ident == "1001" && h.Online != nil && !*h.Online {
				return true
			}
		}
		return false
	}) {
		t.Fatalf("the idle close was not reported offline: %+v", r.plat.all().Health)
	}
	r.logged(t, "1001", "session.closed", "idle_timeout")
}
