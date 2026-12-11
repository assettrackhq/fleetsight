// Answering an alarm with 0x9208, which is the only way a clip ever leaves the camera.
// The alarm sign goes back byte for byte — the camera matches its stored files by it.
package ingest

import (
	"context"
	"log/slog"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/jsatl"

	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
)

const (
	attachmentWait = 5 * time.Second
	// A request waits up to attachmentWait for an answer, so a burst of alarms across a
	// fleet must not become a goroutine each. These numbers hold roughly two hundred
	// requests a second, which is far more alarms than a real fleet raises.
	attachWorkers = 16
	attachQueue   = 512
)

type attachJob struct {
	ident string
	req   decode.Attachment
}

// startAttachmentWorkers gives attachment requests a bounded pool. The alternative — a
// goroutine per alarm — is fine until the day every camera alarms at once.
func (s *Server) startAttachmentWorkers() {
	s.attach = make(chan attachJob, attachQueue)
	for range attachWorkers {
		go func() {
			for job := range s.attach {
				s.requestAttachments(job.ident, job.req)
			}
		}()
	}
}

// askForAttachments hands the request to the pool. A full queue means the fleet is
// alarming faster than the cameras can answer, and that is worth a line in the log.
func (s *Server) askForAttachments(ident string, a decode.Attachment) {
	select {
	case s.attach <- attachJob{ident: ident, req: a}:
	default:
		slog.Error("attachment queue full, clip not requested",
			slog.String("ident", ident), slog.String("alarm", a.AlarmNo))
	}
}

func (s *Server) requestAttachments(ident string, a decode.Attachment) {
	body := jsatl.Request{
		Host:    s.opts.AttachHost,
		TCPPort: uint16(s.opts.AttachPort),
		Sign:    a.Sign,
		AlarmID: a.AlarmNo,
	}.AppendBody(nil)

	ctx, cancel := context.WithTimeout(context.Background(), attachmentWait)
	defer cancel()

	if _, err := s.Ask(ctx, ident, jt808.MsgAlarmUpload, body); err != nil {
		// An unanswered request means no clip, which is worth knowing about.
		slog.Warn("attachment request failed",
			slog.String("ident", ident), slog.String("alarm", a.AlarmNo), slog.Any("err", err))
		return
	}
	slog.Info("attachments requested",
		slog.String("ident", ident), slog.String("alarm", a.AlarmNo), slog.Int("files", a.Count))
}
