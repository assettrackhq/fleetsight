package teltonika

import (
	"context"
	"encoding/binary"
	"errors"
	"io"
	"testing"
	"time"

	tlt "github.com/assettrackhq/teltonika"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/device"
)

func TestABootCommandReachesTheTrackerAndItsReplyComesBack(t *testing.T) {
	const imei = "356307042441013"
	r := newRig(t, Options{})
	conn := r.tracker(t, imei)
	if !r.plat.until(func(b contract.Batch) bool {
		for _, e := range b.Log {
			if e.Ident == imei && e.Event == "session.opened" {
				return true
			}
		}
		return false
	}) {
		t.Fatal("the tracker never opened a session")
	}

	type result struct {
		ans device.Answer
		err error
	}
	done := make(chan result, 1)
	go func() {
		ans, err := r.srv.Do(context.Background(), imei, device.Command{Name: "reboot"})
		done <- result{ans, err}
	}()

	if err := conn.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	pkt := make([]byte, 8)
	if _, err := io.ReadFull(conn, pkt); err != nil {
		t.Fatalf("read command header: %v", err)
	}
	rest := make([]byte, binary.BigEndian.Uint32(pkt[4:8])+4)
	if _, err := io.ReadFull(conn, rest); err != nil {
		t.Fatalf("read command body: %v", err)
	}
	data, err := tlt.Data(append(pkt, rest...))
	if err != nil {
		t.Fatalf("command packet: %v", err)
	}
	var m tlt.Message
	if err := tlt.DecodeMessage(&m, data); err != nil {
		t.Fatalf("decode command: %v", err)
	}
	if m.Codec != tlt.Codec12 || m.Type != tlt.TypeCommand || string(m.Payload) != "cpureset" {
		t.Fatalf("command message = codec %#x type %#x payload %q", m.Codec, m.Type, m.Payload)
	}
	if _, err := conn.Write(tlt.AppendMessage(nil, &tlt.Message{
		Codec: tlt.Codec12, Type: tlt.TypeResponse, Payload: []byte("INI:ok"),
	})); err != nil {
		t.Fatalf("reply: %v", err)
	}

	got := <-done
	if got.err != nil {
		t.Fatalf("Do: %v", got.err)
	}
	if got.ans.Text != "INI:ok" {
		t.Fatalf("answer text = %q, want INI:ok", got.ans.Text)
	}
	if !r.plat.until(func(b contract.Batch) bool {
		sent, answered := false, false
		for _, e := range b.Log {
			if e.Ident != imei {
				continue
			}
			if e.Event == "command.sent" && e.Command == "cpureset" {
				sent = true
			}
			if e.Event == "command.answered" && e.Command == "cpureset" {
				answered = true
			}
		}
		return sent && answered
	}) {
		t.Fatalf("command log entries missing: %+v", r.plat.all().Log)
	}
}

func TestACommandForAnAbsentTrackerIsNotConnected(t *testing.T) {
	r := newRig(t, Options{})
	_, err := r.srv.Do(context.Background(), "356307042441099", device.Command{Name: "reboot"})
	if !errors.Is(err, device.ErrNotConnected) {
		t.Fatalf("Do absent = %v, want ErrNotConnected", err)
	}
}
