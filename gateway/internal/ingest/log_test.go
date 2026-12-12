package ingest

import (
	"context"
	"errors"
	"fmt"
	"os"
	"syscall"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// logged waits for an entry for ident with that event and reason, and returns it.
func (r *rig) logged(t *testing.T, ident, event, reason string) contract.LogEntry {
	t.Helper()
	var got contract.LogEntry
	if !r.plat.until(func(b contract.Batch) bool {
		for _, e := range b.Log {
			if e.Ident == ident && e.Event == event && e.Reason == reason {
				got = e
				return true
			}
		}
		return false
	}) {
		t.Fatalf("no %s %s for %s in %+v", event, reason, ident, r.plat.all().Log)
	}
	return got
}

func TestASessionLogsItsOpeningAndTheCameraHangingUp(t *testing.T) {
	r := newRig(t, Options{})
	dev := r.camera(t, "1001")
	if e := r.logged(t, "1001", "session.opened", ""); e.Detail == "" {
		t.Fatalf("session.opened without the remote address: %+v", e)
	}
	_ = dev.Close()
	r.logged(t, "1001", "session.closed", "by_device")
}

func TestASilentSessionLogsAnIdleTimeout(t *testing.T) {
	r := newRig(t, Options{SessionIdle: 300 * time.Millisecond})
	r.camera(t, "1001")
	r.logged(t, "1001", "session.closed", "idle_timeout")
}

func TestAReplacedSessionIsLoggedAsReplaced(t *testing.T) {
	r := newRig(t, Options{})
	r.camera(t, "1001")
	r.camera(t, "1001")
	r.logged(t, "1001", "session.closed", "replaced")
}

// Close waits for the handlers before the sink stops, so the entry reaches the platform.
func TestAGatewayShutdownIsLoggedButNotReportedOffline(t *testing.T) {
	r := newRig(t, Options{})
	r.camera(t, "1001")
	_ = r.srv.Close()
	r.logged(t, "1001", "session.closed", "gateway_restart")
	for _, h := range r.plat.all().Health {
		if h.Online != nil && !*h.Online {
			t.Fatalf("a shutdown reported the camera offline: %+v", h)
		}
	}
}

func TestCloseReasons(t *testing.T) {
	for _, c := range []struct {
		err    error
		reason string
	}{
		{nil, "by_device"},
		{fmt.Errorf("read: %w", syscall.ECONNRESET), "by_device"},
		{fmt.Errorf("read: %w", os.ErrDeadlineExceeded), "idle_timeout"},
		{errors.New("jt808: panic: boom"), "error"},
	} {
		reason, detail := closeReason(c.err)
		if reason != c.reason || (reason == "error") != (detail != "") {
			t.Errorf("closeReason(%v) = %q %q, want %q", c.err, reason, detail, c.reason)
		}
	}
}

func TestACommandLogsItsFailures(t *testing.T) {
	r := newRig(t, Options{})
	r.camera(t, "1001")

	if _, err := r.srv.Ask(context.Background(), "2002", jt808.MsgQueryParams, nil, jt808.MsgParameterList); !errors.Is(err, ErrNotConnected) {
		t.Fatalf("ask an absent camera: %v", err)
	}
	if e := r.logged(t, "2002", "command.failed", "not_connected"); e.Command != "0x8104" {
		t.Fatalf("command written %q", e.Command)
	}

	// The test camera reads nothing after registering, so the command goes unanswered.
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	if _, err := r.srv.Ask(ctx, "1001", jt808.MsgQueryParams, nil, jt808.MsgParameterList); err == nil {
		t.Fatal("an unanswered command came back answered")
	}
	r.logged(t, "1001", "command.sent", "")
	r.logged(t, "1001", "command.failed", "no_answer")
}
