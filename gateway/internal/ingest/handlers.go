// The messages the gateway reads: a position, a backlog of positions, and a file the camera sends up.
// Each session keeps its own decoding buffers, so a fleet reporting all day allocates nothing.
package ingest

import (
	"bytes"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/server"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
)

// ErrNotConnected is what a command gets when the camera has no session.
var ErrNotConnected = errors.New("camera is not connected")

// state is one camera's decoding scratch space and the alarm word of its last report,
// which is what makes a condition that stays true one event rather than a stream.
type state struct {
	// mu guards the state against the zone timer, which releases held reports from its own goroutine.
	mu sync.Mutex
	// ident is who online() admitted. The library renames a session whenever a header carries
	// another number, and only the admitted one passed the allowlist.
	ident     string
	prevAlarm uint32
	loc       jt808.Location
	batch     jt808.Batch
	file      jt808.Multimedia
	// zoneUntil is when the wait for the camera's 0x6006 answer ends; zero once the
	// connection is no longer holding reports. held are the reports waiting for it, and
	// timer releases them if the answer does not arrive.
	zoneUntil time.Time
	held      []*jt808.Message
	timer     *time.Timer
}

func (s *Server) message(sess *server.Session, m *jt808.Message) {
	st, ok := sess.Data.(*state)
	if !ok {
		// No state means online() would not admit this camera. Its registration has been
		// answered by now, so this is where the connection ends — and a camera that skips
		// registration altogether and starts reporting arrives here on its first message.
		_ = sess.Close()
		return
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	if sess.Ident() != st.ident {
		slog.Warn("session changed its device number, closing",
			slog.String("admitted", st.ident), slog.String("now", sess.Ident()))
		_ = sess.Close()
		return
	}
	s.door.Active(sess, st.ident)
	if m.Header.ID == msgSystemInfo {
		// The answer declares the new zone before releasing what waited for it.
		s.handle(sess, st, m)
		s.release(sess, st)
		return
	}
	if s.hold(sess, st, m) {
		return
	}
	s.handle(sess, st, m)
}

// handle routes one message that is ready to be read.
func (s *Server) handle(sess *server.Session, st *state, m *jt808.Message) {
	switch m.Header.ID {
	case jt808.MsgLocation:
		if err := st.loc.Decode(m.Body); err != nil {
			slog.Warn("unreadable location report",
				slog.String("ident", sess.Ident()), slog.Any("err", err))
			s.opts.Raw.Note("unreadable", sess.Ident(), uint32(m.Header.ID), m.Body)
			return
		}
		res := s.opts.Decoder.Location(sess.Ident(), &st.loc, st.prevAlarm)
		st.prevAlarm = st.loc.Alarm
		s.emit(sess, res)

	case jt808.MsgLocationBatch:
		// The blind-spot catch-up: everything the camera buffered while it had no
		// network. Same decoding, only the clock says how late it is.
		if err := st.batch.Decode(m.Body); err != nil {
			slog.Warn("unreadable batch report",
				slog.String("ident", sess.Ident()), slog.Any("err", err))
			s.opts.Raw.Note("unreadable", sess.Ident(), uint32(m.Header.ID), m.Body)
			return
		}
		// Items chain from the last live report, so an SOS held across the backlog is one
		// event at its first item. st.prevAlarm is left alone: the backlog is older than
		// the live state it would overwrite.
		prev := st.prevAlarm
		for i := range st.batch.Items {
			item := &st.batch.Items[i]
			res := s.opts.Decoder.Location(sess.Ident(), item, prev)
			prev = item.Alarm
			res.Position.Kind = "batch"
			if st.batch.Stored == 1 {
				res.Position.Kind = "stored"
			}
			s.emit(sess, res)
		}

	case jt808.MsgMultimedia:
		s.storeFile(sess, st, m)

	case jt808.MsgMediaEvent:
		// The camera announcing a file it is about to send. Nothing to do: the file
		// itself carries the same header, and acting twice would file it twice.
		slog.Debug("media event", slog.String("ident", sess.Ident()))

	case jt808.MsgFTPUploadDone:
		s.uploadDone(sess.Ident(), m)

	case msgQueryTime:
		s.answerTime(sess)

	case msgSystemInfo:
		s.systemInfo(sess, m)

	default:
		// Everything else the camera decided to send. The session layer answers the
		// standard's own bookkeeping and hands command replies to whoever is waiting,
		// so what reaches here and is not in that list is a message nobody reads —
		// which, on a model the factory has not documented, is the thing to find out.
		if !answered[m.Header.ID] {
			s.opts.Raw.Note("message", sess.Ident(), uint32(m.Header.ID), m.Body)
		}
	}
}

// answered lists the messages something else in the process deals with: the session layer
// replies to them itself, or a command is waiting for them. Silence about those is correct.
var answered = map[jt808.MsgID]bool{
	jt808.MsgTerminalReply: true,
	jt808.MsgHeartbeat:     true,
	jt808.MsgUnregister:    true,
	jt808.MsgRegister:      true,
	jt808.MsgAuth:          true,
	jt808.MsgParameterList: true,
	jt808.MsgShootReply:    true,
	jt808.MsgAVAttributes:  true,
	jt808.MsgResourceList:  true,
	jt808.MsgAlarmFiles:    true,
	jt808.MsgFileInfo:      true,
	jt808.MsgFileDone:      true,
}

// uploadDone is the camera's verdict on a card pull, which arrives whenever the transfer
// ends — minutes after the order, and long after the command that sent it answered. It is
// nobody's reply, so it is matched to the pull by the serial it echoes and sent on.
func (s *Server) uploadDone(ident string, m *jt808.Message) {
	var done jt808.FTPUploadDone
	if err := done.Decode(m.Body); err != nil {
		slog.Warn("unreadable upload result", slog.String("ident", ident), slog.Any("err", err))
		s.opts.Raw.Note("unreadable", ident, uint32(m.Header.ID), m.Body)
		return
	}
	if s.opts.Pulls == nil {
		return
	}
	p, ok := s.opts.Pulls.BySerial(ident, done.Serial)
	if !ok {
		// A result for a pull this process never ordered: the gateway restarted, or the
		// camera is answering something from a previous life. The platform has its own
		// timeout for that, and guessing which request it was would be worse.
		slog.Info("upload result with no matching request",
			slog.String("ident", ident), slog.Int("serial", int(done.Serial)))
		return
	}
	s.opts.Sink.Upload(contract.Upload{
		RequestID: p.ID,
		Ident:     ident,
		At:        s.opts.Now().UTC(),
		Result:    int(done.Result),
	})
	// Every upload has finished by now: the camera sends this after the last 226, and the
	// receiver files a clip before it sends that.
	s.opts.Pulls.Forget(p.ID)
	slog.Info("card pull finished",
		slog.String("ident", ident), slog.String("request", p.ID), slog.Int("result", int(done.Result)))
}

// mediaKinds names the contract kind for each of the three things 0x0801 can carry.
// A still that the platform asked for and one a collision triggered are the same kind
// of object; why it exists is the event's business, not the file's.
var mediaKinds = map[uint8]string{0: "snapshot", 1: "audio", 2: "event_clip"}

// storeFile takes a file the camera pushed over the control socket — a snapshot, in
// practice — and puts it where an attachment would have landed. The acknowledgement is
// what stops the camera resending it, so it goes out even when storing failed: a file
// this gateway cannot write is not one a retry will fix.
func (s *Server) storeFile(sess *server.Session, st *state, m *jt808.Message) {
	ident := sess.Ident()
	if err := st.file.Decode(m.Body); err != nil {
		slog.Warn("unreadable media upload", slog.String("ident", ident), slog.Any("err", err))
		s.opts.Raw.Note("unreadable", ident, uint32(m.Header.ID), m.Body)
		return
	}
	f := &st.file

	at := f.Position.Time.In(s.opts.Decoder.LocOf(ident))
	if at.IsZero() {
		at = s.opts.Now()
	}
	// The camera's file counter starts over when it reboots, so the id alone would give a new
	// picture the name and key of an old one: the platform would drop it as a duplicate and
	// the store would overwrite the file. A resend carries the same clock, so it still
	// lands on one row.
	stamp := at.UTC().Unix()
	name := fmt.Sprintf("%s_%d_%d_%d%s", ident, f.Channel, f.ID, stamp, f.Extension())
	channel := int(f.Channel)
	kind, ok := mediaKinds[f.Kind]
	if !ok {
		kind = "snapshot"
	}
	row, err := s.opts.Files.Keep(contract.Media{
		Key:        fmt.Sprintf("%s:%d:%d", ident, f.ID, stamp),
		Ident:      ident,
		Kind:       kind,
		Channel:    &channel,
		StartedAt:  at.UTC(),
		StorageKey: media.Key(ident, at, name),
		FileName:   name,
	}, bytes.NewReader(f.Data))
	if err != nil {
		slog.Error("storing media upload",
			slog.String("ident", ident), slog.String("file", name), slog.Any("err", err))
	} else {
		slog.Info("media stored",
			slog.String("ident", ident), slog.String("key", row.StorageKey), slog.Int64("bytes", row.SizeBytes))
	}

	if err := sess.Send(jt808.MsgMediaReply,
		jt808.MultimediaReply{ID: f.ID}.AppendBody(nil)); err != nil {
		slog.Warn("acknowledging a media upload", slog.String("ident", ident), slog.Any("err", err))
	}
}

// The time query of JT/T 808-2019 (0x0004) and its answer (0x8004), which the protocol library
// does not name: the camera asks, the platform answers with UTC, and a camera that keeps its
// clock from the platform sets it from that.
const (
	msgQueryTime  jt808.MsgID = 0x0004
	msgServerTime jt808.MsgID = 0x8004
	msgSystemInfo jt808.MsgID = 0x6006
)

// answerTime tells the camera the time in UTC, as BCD YY-MM-DD-hh-mm-ss.
func (s *Server) answerTime(sess *server.Session) {
	now := s.opts.Now().UTC()
	t := jt808.Time{
		Year: uint8(now.Year() % 100), Month: uint8(now.Month()), Day: uint8(now.Day()),
		Hour: uint8(now.Hour()), Minute: uint8(now.Minute()), Second: uint8(now.Second()),
	}
	if err := sess.Send(msgServerTime, t.AppendBCD(nil)); err != nil {
		slog.Warn("time query not answered", slog.String("ident", sess.Ident()), slog.Any("err", err))
		return
	}
	slog.Info("camera asked the time", slog.String("ident", sess.Ident()))
}
