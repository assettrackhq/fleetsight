package ingest

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/terminal"

	"github.com/assettrackhq/routly/gateway/internal/device"
)

func TestAnUnsupportedCommandIsRefused(t *testing.T) {
	t.Parallel()
	r := newRig(t, Options{})
	_ = r.camera(t, "1001")
	_, err := r.srv.Do(context.Background(), "1001", device.Command{Name: "custom"})
	if !errors.Is(err, device.ErrUnsupported) {
		t.Fatalf("Do custom = %v, want ErrUnsupported", err)
	}
}

func TestACommandForAnAbsentCameraIsNotConnected(t *testing.T) {
	r := newRig(t, Options{})
	_, err := r.srv.Do(context.Background(), "2002", device.Command{Name: "reboot"})
	if !errors.Is(err, device.ErrNotConnected) {
		t.Fatalf("Do absent = %v, want ErrNotConnected", err)
	}
}

func TestARebootTheCameraDeclinesIsRefused(t *testing.T) {
	t.Parallel()
	r := newRig(t, Options{})
	dev := r.camera(t, "3003")
	go ackControl(dev, jt808.ResultFailure)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_, err := r.srv.Do(ctx, "3003", device.Command{Name: "reboot"})
	if !errors.Is(err, device.ErrRefused) {
		t.Fatalf("Do reboot = %v, want ErrRefused", err)
	}
}

func TestARebootTheCameraTakesIsAnswered(t *testing.T) {
	t.Parallel()
	r := newRig(t, Options{})
	dev := r.camera(t, "4004")
	go ackControl(dev, jt808.ResultOK)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if _, err := r.srv.Do(ctx, "4004", device.Command{Name: "reboot"}); err != nil {
		t.Fatalf("Do reboot = %v", err)
	}
}

// ackControl answers the first 0x8105 with result; the server's own queries before it go unanswered.
func ackControl(dev *terminal.Client, result uint8) {
	for {
		msg, err := dev.Read()
		if err != nil {
			return
		}
		if msg.Header.ID == jt808.MsgControl {
			_ = dev.Ack(msg, result)
			return
		}
	}
}
