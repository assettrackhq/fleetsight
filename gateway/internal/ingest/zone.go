// Asking a camera its time zone on connect, and holding the reports whose times depend on it.
package ingest

import (
	"log/slog"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/server"

	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
)

// zoneWait is how long a connection holds time-bearing reports for the camera's answer.
var zoneWait = 5 * time.Second

// zoneClockAgreement is how far the camera's RTC may be from the gateway's clock plus its
// stated GMT offset before the zone is treated as the watermark's alone.
const zoneClockAgreement = 2 * time.Minute

// timeBearing are the reports whose times are read in the camera's zone. A media upload is
// not one: its 0x8800 acknowledgement must go out at once or the camera resends the file.
var timeBearing = map[jt808.MsgID]bool{
	jt808.MsgLocation:      true,
	jt808.MsgLocationBatch: true,
}

// askZone sends the text BSJ cameras answer with 0x6006, carrying GMT in their system info.
// Send, not Request: the camera's 0x0001 acknowledgement would satisfy a waiter with nothing.
func (s *Server) askZone(sess *server.Session) {
	p := jt808.TextMessage{
		Flags:   jt808.TextUrgent,
		Kind:    1,
		Text:    []byte("*getinfo#system*"),
		Version: sess.Version(),
	}
	if err := sess.Send(jt808.MsgTextMessage, p.AppendBody(nil)); err != nil {
		slog.Info("camera zone not asked", slog.String("ident", sess.Ident()), slog.Any("err", err))
	}
}

// systemInfo reads the zone and wall clock a camera states in 0x6006.
func (s *Server) systemInfo(sess *server.Session, m *jt808.Message) {
	ident := sess.Ident()
	offset, ok := decode.SystemInfoZone(m.Body)
	if !ok {
		slog.Warn("unreadable system info", slog.String("ident", ident))
		s.opts.Raw.Note("unreadable", ident, uint32(m.Header.ID), m.Body)
		return
	}
	rtcText := ""
	if rtc, ok := decode.SystemInfoClock(m.Body); ok {
		rtcText = rtc.Format("2006-01-02 15:04:05")
		diff := rtc.Sub(s.opts.Now().UTC()) - offset
		if diff < -zoneClockAgreement || diff > zoneClockAgreement {
			slog.Warn("camera zone does not match its clock",
				slog.String("ident", ident), slog.Duration("offset", offset), slog.String("rtc", rtcText))
			return
		}
	}
	s.opts.Decoder.Clocks.Declare(ident, offset)
	if got, ok := s.opts.Decoder.Clocks.Offset(ident); !ok || got != offset {
		slog.Warn("camera zone not accepted", slog.String("ident", ident), slog.Duration("offset", offset))
		return
	}
	slog.Info("camera zone", slog.String("ident", ident),
		slog.Duration("offset", offset), slog.String("rtc", rtcText))
}

// hold keeps a time-bearing report while the connection waits for the camera's zone. It
// reports whether the message was held. The caller holds st.mu.
func (s *Server) hold(sess *server.Session, st *state, m *jt808.Message) bool {
	if st.zoneUntil.IsZero() || !timeBearing[m.Header.ID] {
		return false
	}
	st.held = append(st.held, m.Clone())
	return true
}

// release handles the held reports in arrival order, then stops waiting and its timer. The
// wait, timer and slice are cleared first so a handler that panics cannot replay the same
// reports or leave the wait armed. The caller holds st.mu.
func (s *Server) release(sess *server.Session, st *state) {
	if st.timer != nil {
		st.timer.Stop()
		st.timer = nil
	}
	if st.zoneUntil.IsZero() {
		return
	}
	held := st.held
	st.held = nil
	st.zoneUntil = time.Time{}
	for _, m := range held {
		s.handle(sess, st, m)
	}
}
