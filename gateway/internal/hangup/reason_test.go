package hangup

import (
	"errors"
	"fmt"
	"os"
	"syscall"
	"testing"
)

func TestCloseReasons(t *testing.T) {
	for _, c := range []struct {
		err    error
		reason string
	}{
		{nil, "by_device"},
		{fmt.Errorf("read: %w", syscall.ECONNRESET), "by_device"},
		{fmt.Errorf("read: %w", syscall.ECONNABORTED), "by_device"},
		{fmt.Errorf("write: %w", syscall.EPIPE), "by_device"},
		{fmt.Errorf("read: %w", os.ErrDeadlineExceeded), "idle_timeout"},
		{errors.New("jt808: panic: boom"), "error"},
	} {
		reason, detail := Reason(c.err)
		if reason != c.reason || (reason == "error") != (detail != "") {
			t.Errorf("Reason(%v) = %q %q, want %q", c.err, reason, detail, c.reason)
		}
	}
}
