package ingest

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"syscall"
	"time"

	"github.com/assettrackhq/jt808"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

// note puts one entry in the camera's device log.
func (s *Server) note(e contract.LogEntry) {
	e.At = s.opts.Now()
	s.opts.Sink.Log(e)
}

// CloseReason reads why a session's socket ended from the error it closed with, for both
// listeners. The jt808 scanner turns EOF into nil, so nil is the camera hanging up.
func CloseReason(err error) (reason, detail string) {
	var ne net.Error
	switch {
	case err == nil, errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF), errors.Is(err, syscall.ECONNRESET):
		return "by_device", ""
	case errors.As(err, &ne) && ne.Timeout():
		return "idle_timeout", ""
	}
	return "error", err.Error()
}

// Ask sends a command to a camera and waits for the answer it is supposed to give.
// A camera that is not connected is an error, not a timeout. Every command is logged; a
// camera that is not connected was sent nothing, so its entry is the failure alone.
func (s *Server) Ask(ctx context.Context, ident string, id jt808.MsgID, body []byte, want ...jt808.MsgID) (*jt808.Message, error) {
	cmd := fmt.Sprintf("0x%04x", uint16(id))
	sess := s.jt.Session(ident)
	if sess == nil {
		s.note(contract.LogEntry{Ident: ident, Event: "command.failed", Reason: "not_connected", Command: cmd})
		return nil, ErrNotConnected
	}
	s.note(contract.LogEntry{Ident: ident, Event: "command.sent", Command: cmd})
	start := time.Now()
	msg, err := sess.Request(ctx, id, body, want...)
	rtt := int(time.Since(start).Milliseconds())
	var reply jt808.GeneralReply
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		s.note(contract.LogEntry{Ident: ident, Event: "command.failed", Reason: "no_answer", Command: cmd})
	case err != nil:
		// The session went while the command waited, or the write itself failed.
		s.note(contract.LogEntry{Ident: ident, Event: "command.failed", Reason: "not_connected", Command: cmd, Detail: err.Error()})
	case msg.Header.ID == jt808.MsgTerminalReply && reply.Decode(msg.Body) == nil && reply.Result != jt808.ResultOK:
		s.note(contract.LogEntry{Ident: ident, Event: "command.failed", Reason: "refused", Command: cmd,
			Detail: fmt.Sprintf("result %d", reply.Result)})
	default:
		s.note(contract.LogEntry{Ident: ident, Event: "command.answered", Command: cmd, RttMs: &rtt})
	}
	return msg, err
}
