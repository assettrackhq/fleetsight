package n9mlink

import (
	"bufio"
	"errors"
	"log/slog"
	"net"
	"reflect"
	"strings"
	"sync"
	"time"

	"github.com/assettrackhq/n9m"

	"github.com/assettrackhq/routly/gateway/internal/clock"
	"github.com/assettrackhq/routly/gateway/internal/contract"
	"github.com/assettrackhq/routly/gateway/internal/decode"
	zonehold "github.com/assettrackhq/routly/gateway/internal/zone"
)

// writeWait bounds a write to a recorder whose modem stopped reading.
const writeWait = 10 * time.Second

// maxPendingParams bounds the telemetry values held for the next position: a device inventing
// keys would otherwise hold memory on the link without end.
const maxPendingParams = 64

// maxWholeSeconds bounds the recent whole seconds a link remembers to space positions in.
const maxWholeSeconds = 8

// maxWholeMs is the highest millisecond offset a whole second may take; it also bounds the
// payloads remembered for one second.
const maxWholeMs = 99

type wholePayload struct {
	pos contract.Position
	ms  int
}

type wholeSecond struct {
	payloads []wholePayload
}

// errRefused ends a link whose DSNO is not on the allowlist. The protocol has no answer that
// means "not this server", so the socket closing is the answer.
var errRefused = errors.New("n9m: device not on the allowlist")

// errLinkClosed is returned to an ask whose control link ended before the answer came.
var errLinkClosed = errors.New("n9m: control link closed")

// link is one registered recorder's connection. Only its own handler touches it.
type link struct {
	ident   string
	session string
	conn    net.Conn
	// writeMu keeps acks and the control API's live orders from interleaving frames on
	// the one socket; the device answers on the same link.
	writeMu sync.Mutex
	// waitMu guards waiters, the commands waiting for a RESPONSE on this link, and the
	// STORM serials that tie a file list or calendar answer to its question.
	waitMu       sync.Mutex
	waiters      map[string]chan *n9m.Result
	stormWaiters map[int]chan *n9m.Message
	serial       int
	// done closes when the control connection ends, so an outstanding ask returns
	// instead of waiting for a command timeout on a socket that is gone.
	done     chan struct{}
	doneOnce sync.Once
	// reachMu serialises reach probes on this link; configWait receives the next
	// CONFIGMODEL answer, which is the recorder proving it is listening.
	reachMu      sync.Mutex
	configWaitMu sync.Mutex
	configWait   chan struct{}
	// fpsMu guards fps, the configured frame rate of each channel per stream, from
	// the answer to CONFIGMODEL GET. Zero means unknown and the live clock uses its
	// default.
	fpsMu sync.RWMutex
	fps   map[int]channelFPS
	// clockMu guards the recorder's clock offset in minutes east of UTC, from
	// TIMEP.OFS. Card commands and playback carry recorder-clock times; positions and
	// alarms use the same clock book the decoder reads.
	clockMu         sync.RWMutex
	recorderOffset  int
	recorderClockOK bool
	// clocks is the gateway's clock book, where the declared TIMEP.OFS is kept over a
	// restart and a live P.T may teach an offset until the recorder declares one.
	clocks *clock.Book
	// last is the latest position the recorder reported, where an alarm without a valid
	// position of its own is placed.
	last decode.Frame
	// lastFix is the last ordinary position that had a fix, as sent to the sink. An alarm
	// without a fix of its own copies its place when it is not older than this.
	lastFix contract.Position
	// params are telemetry values waiting for the next position: telemetry carries no
	// position, so its mapped fields are merged into the next one and cleared.
	params map[string]any
	// whole maps each recent whole second (by Unix time) to the payloads placed in it
	// and the millisecond each was given; wholeOrder keeps insertion order so the
	// oldest second is evicted past maxWholeSeconds.
	whole      map[int64]*wholeSecond
	wholeOrder []int64
	// modemOfflineLogged keeps a recorder's offline modem report to one INFO line per link.
	modemOfflineLogged bool
	// configDecodeLogged keeps a recorder's undecodable frame rate block to one line per link.
	configDecodeLogged bool
	// satellites is the latest GPS.PLANNET telemetry reported, when it carried one.
	satellites *int
	// rawMu guards rawWait, the one raw diagnostic command waiting for an answer.
	rawMu   sync.Mutex
	rawWait *rawTap
	// procMu serialises message handling with the zone timer that releases held frames.
	procMu sync.Mutex
	hold   zonehold.Hold[heldFrame]
}

func (s *Server) serveConn(c net.Conn) {
	defer s.gate.Release()
	defer c.Close()
	br := bufio.NewReader(c)
	frames := n9m.NewFrameReader(br)
	var ln *link
	var err error
	for {
		// The gate holds a connection nobody has admitted to its own, shorter deadline.
		deadline := time.Time{}
		if s.opts.SessionIdle > 0 {
			deadline = time.Now().Add(s.opts.SessionIdle)
		}
		_ = c.SetReadDeadline(deadline)
		payload, ferr := frames.Next()
		if ferr != nil {
			err = ferr
			break
		}
		typ := frames.Type()
		if ln == nil {
			// The device opens an empty connection every 30 seconds beside its control one;
			// it times out at the gate's pre-auth deadline and is dropped without a note.
			m, perr := n9m.Parse(payload)
			if errors.Is(perr, n9m.ErrNotJSON) {
				continue
			}
			if perr != nil {
				err = perr
				break
			}
			if m.Kind() == n9m.KindCreateStream {
				s.media(c, br, m)
				return
			}
			if m.Kind() != n9m.KindConnect {
				continue
			}
			if ln, err = s.register(c, m); err != nil {
				break
			}
			continue
		}
		if err = s.message(ln, typ, payload); err != nil {
			break
		}
	}
	if ln != nil {
		s.releaseZone(ln)
		s.door.Closed(ln, ln.ident, err)
		ln.close()
		s.linkClosed(ln)
	}
}

// register answers CONNECT and admits the recorder under its DSNO.
func (s *Server) register(c net.Conn, m *n9m.Message) (*link, error) {
	info, err := m.ConnectInfo()
	if err != nil {
		return nil, errors.New("n9m: connect without a serial number")
	}
	ident, addr, now := strings.ToUpper(info.DSNO), c.RemoteAddr().String(), s.opts.Now()
	if !s.opts.Allow.AllowsN9M(ident) {
		slog.Warn("recorder not on the allowlist", slog.String("ident", ident), slog.String("addr", addr))
		s.opts.Allow.RefusedN9M(ident, addr, now)
		return nil, errRefused
	}

	ln := &link{ident: ident, session: m.Session, conn: c, done: make(chan struct{}),
		clocks: s.opts.Decoder.Clocks}
	if err := ln.writeJSON(n9m.AckConnect(m.Session)); err != nil {
		return nil, err
	}
	s.gate.Admit(addr)
	s.conns.Name(addr, ident)
	// Ask for the configured frame rates before any live session can use them: the
	// media channel carries no timestamps, so its clock is reconstructed from FPS.
	if err := ln.writeJSON(n9m.GetChannelConfig(m.Session)); err != nil {
		return nil, err
	}
	// AR is a second GET so a firmware that refuses the sub stream group cannot
	// take the original MAIN+TIMEP+DOSD answer with it.
	arConfig, err := channelARConfigRequest(m.Session)
	if err != nil {
		return nil, err
	}
	if err := ln.writeJSON(arConfig); err != nil {
		return nil, err
	}
	// The link is known before the session book says the recorder is online, so an
	// order that follows the online report has a control link to go out on.
	s.addLink(ln)
	s.startZoneHold(ln)
	// A recorder that reconnects before its old socket is noticed has two, and only the newer
	// one is real.
	if old, ok := s.door.Opened(ln, ident, addr, info.Firmware, s.opts.Decoder.N9MHealth(info)).(*link); ok {
		_ = old.conn.Close()
	}
	return ln, nil
}

// message handles one frame from a registered recorder. Only a failed write ends the link:
// a frame this gateway cannot read is written down and the next one is read.
func (s *Server) message(ln *link, typ n9m.FrameType, payload []byte) error {
	ln.procMu.Lock()
	defer ln.procMu.Unlock()
	return s.messageLocked(ln, typ, payload, true)
}

// messageLocked handles one frame, replaying held frames after their zone is known. arrived is
// false on replay so the raw tap does not record it twice.
func (s *Server) messageLocked(ln *link, typ n9m.FrameType, payload []byte, arrived bool) error {
	s.door.Active(ln, ln.ident)
	if typ == n9m.FrameTypeBinary {
		if arrived && s.holdFrame(ln, typ, payload) {
			return nil
		}
		p, err := n9m.DecodeBinaryPosition(payload, time.UTC)
		if err != nil {
			s.opts.Raw.Note("unreadable", ln.ident, uint32(typ), payload)
			return nil
		}
		p.Time = s.n9mPositionTime(ln, wallUTC(p.Time))
		pos, f := s.opts.Decoder.N9MBinaryPosition(ln.ident, p)
		s.position(ln, pos, f)
		return nil
	}
	m, err := n9m.Parse(payload)
	if errors.Is(err, n9m.ErrNotJSON) {
		return nil
	}
	if err != nil {
		s.opts.Raw.Note("unreadable", ln.ident, uint32(typ), payload)
		return nil
	}
	if arrived {
		ln.tap(m.Raw())
	}
	if arrived && n9mHeld(m) {
		if m.Kind() == n9m.KindTelemetry {
			if _, _, err := s.opts.Decoder.N9MTelemetry(m); err != nil {
				s.opts.Raw.Note("unreadable", ln.ident, uint32(typ), m.Raw())
				return nil
			}
			if s.holdFrame(ln, typ, payload) {
				return ln.writeJSON(n9m.AckTelemetry(m.TaskID))
			}
		} else if s.holdFrame(ln, typ, payload) {
			return nil
		}
	}
	if m.Module == n9m.ModuleStorm && hasSTORMResponse(m) {
		if ln.resolveStorm(m) {
			return nil
		}
	}
	switch m.Kind() {
	case n9m.KindCommandResult:
		res, err := m.Result()
		if err != nil || res == nil {
			s.opts.Raw.Note("unreadable", ln.ident, uint32(typ), m.Raw())
			return nil
		}
		ln.resolve(m.Operation, res)
		return nil
	case n9m.KindChannelConfig:
		ln.configAnswered()
		parsed, err := parseChannelFPSResult(m)
		if err != nil {
			s.opts.Raw.Note("unreadable", ln.ident, uint32(typ), m.Raw())
			return nil
		}
		offset, offsetOK, offsetErr := parseChannelOffset(m)
		if parsed.mainErr != nil || parsed.subErr != nil || offsetErr != nil {
			if !ln.configDecodeLogged {
				slog.Info("n9m ignoring undecodable channel config part",
					slog.String("ident", ln.ident), slog.Any("err", errors.Join(parsed.mainErr, parsed.subErr, offsetErr)))
				ln.configDecodeLogged = true
			}
		}
		if offsetOK {
			ln.setRecorderOffset(offset)
			// The recorder states the zone its clock runs in; the same book JT/T 808 declares
			// its zone into carries it to position and alarm decoding.
			s.opts.Decoder.Clocks.Declare(ln.ident, time.Duration(offset)*time.Minute)
		}
		ln.setFPS(parsed.main, parsed.sub)
		s.applyFPS(ln.ident, parsed.main, parsed.sub)
		if offsetOK {
			s.releaseHeldLocked(ln)
		}
		return nil
	case n9m.KindKeepalive:
		return ln.writeJSON(n9m.AckKeepalive(m.Session))
	case n9m.KindTelemetry:
		params, satellites, err := s.opts.Decoder.N9MTelemetry(m)
		if err != nil {
			s.opts.Raw.Note("unreadable", ln.ident, uint32(typ), m.Raw())
			return nil
		}
		if len(params) > 0 {
			ln.mergeParams(params)
		}
		if satellites != nil {
			ln.satellites = satellites
		}
		if arrived {
			return ln.writeJSON(n9m.AckTelemetry(m.TaskID))
		}
		return nil
	case n9m.KindIOStatus:
		st, err := m.IOStatus(time.UTC)
		if err != nil {
			s.opts.Raw.Note("unreadable", ln.ident, uint32(typ), m.Raw())
			return nil
		}
		if st.Position != nil {
			p := *st.Position
			p.Time = s.n9mPositionTime(ln, wallUTC(p.Time))
			pos, f := s.opts.Decoder.N9MPosition(ln.ident, &p, st.Ignition, st.Inputs)
			s.position(ln, pos, f)
		} else {
			if st.Ignition != nil {
				ln.addParam(decode.N9MEngineIgnition, *st.Ignition)
			}
			ln.mergeParams(s.opts.Decoder.N9MInputs(st.Inputs))
		}
	case n9m.KindDevInfoChange:
		modem, err := m.Modem()
		if err != nil {
			s.opts.Raw.Note("unreadable", ln.ident, uint32(typ), m.Raw())
			return nil
		}
		if modem == nil {
			s.opts.Raw.Note("message", ln.ident, uint32(typ), m.Raw())
			return nil
		}
		if !modem.Online() {
			if !ln.modemOfflineLogged {
				slog.Info("recorder reports its modem offline", slog.String("ident", ln.ident))
				ln.modemOfflineLogged = true
			}
			return nil
		}
		ln.mergeParams(s.opts.Decoder.N9MModem(modem))
	case n9m.KindAlarm:
		// P.T is parsed in the recorder's zone so the decoder can recover its wall clock, but
		// it never goes through the clock book: an alarm's P.T may run on another clock and
		// must not teach a zone.
		a, err := m.Alarm(s.opts.Decoder.LocOf(ln.ident))
		if err != nil {
			s.opts.Raw.Note("unreadable", ln.ident, uint32(typ), m.Raw())
			return nil
		}
		last := ln.last
		last.Ident = ln.ident
		params := s.opts.Decoder.N9MAlarmParams(a)
		if e, ok := s.opts.Decoder.N9MAlarm(last, a); ok {
			e.Detail = params
			s.opts.Sink.Event(e)
			s.door.Count(ln, ln.ident, 0, 1)
		} else if !s.opts.Decoder.N9MAlarmKnown(a) && a.Start {
			s.opts.Raw.Note("alarm", ln.ident, uint32(a.Type)<<16|uint32(a.CmdType), m.Raw())
		}
		pos := s.opts.Decoder.N9MAlarmPosition(ln.ident, ln.lastFix, a)
		for k, v := range params {
			pos.Params[k] = v
		}
		if ln.satellites != nil {
			pos.Satellites = ln.satellites
		}
		s.opts.Sink.Position(pos)
		s.door.Count(ln, ln.ident, 1, 0)
	default:
		s.opts.Raw.Note("message", ln.ident, uint32(typ), m.Raw())
	}
	return nil
}

func (ln *link) mergeParams(params map[string]any) {
	for k, v := range params {
		ln.addParam(k, v)
	}
}

func (ln *link) addParam(k string, v any) {
	if ln.params == nil {
		ln.params = map[string]any{}
	}
	if _, ok := ln.params[k]; ok || len(ln.params) < maxPendingParams {
		ln.params[k] = v
	}
}

func (s *Server) position(ln *link, pos contract.Position, f decode.Frame) {
	// A repeat is recognised on the decoded frame, since what the link holds differs
	// between two copies of it. The server drops a repeat, so the pending params wait
	// for the next new position.
	repeat := ln.spaceWholeSecond(&pos)
	if ln.params != nil && !repeat {
		merged := make(map[string]any, len(ln.params)+len(pos.Params))
		for k, v := range ln.params {
			merged[k] = v
		}
		for k, v := range pos.Params {
			merged[k] = v
		}
		pos.Params = merged
		ln.params = nil
	}
	if ln.satellites != nil {
		pos.Satellites = ln.satellites
	}
	s.opts.Sink.Position(pos)
	s.door.Count(ln, ln.ident, 1, 0)
	ln.last = f
	if pos.Params["position.valid"] == true {
		ln.lastFix = pos
	}
}

// spaceWholeSecond gives each position in a whole second its own millisecond so the
// server, which drops a repeated (ident, time), keeps them all. An exact repeat keeps
// the millisecond it was given before and is reported as one.
func (ln *link) spaceWholeSecond(pos *contract.Position) bool {
	if pos.OccurredAt.Nanosecond() != 0 {
		return false
	}
	base := pos.OccurredAt
	prev := *pos
	prev.ReceivedAt = time.Time{}
	key := base.Unix()
	second := ln.whole[key]
	if second == nil {
		if ln.whole == nil {
			ln.whole = map[int64]*wholeSecond{}
		}
		second = &wholeSecond{}
		ln.whole[key] = second
		ln.wholeOrder = append(ln.wholeOrder, key)
		for len(ln.wholeOrder) > maxWholeSeconds {
			oldest := ln.wholeOrder[0]
			ln.wholeOrder = ln.wholeOrder[1:]
			delete(ln.whole, oldest)
		}
	}
	for _, seen := range second.payloads {
		if reflect.DeepEqual(prev, seen.pos) {
			pos.OccurredAt = base.Add(time.Duration(seen.ms) * time.Millisecond)
			return true
		}
	}
	ms := len(second.payloads)
	if ms > maxWholeMs {
		ms = maxWholeMs
	}
	if len(second.payloads) < maxWholeMs {
		second.payloads = append(second.payloads, wholePayload{pos: prev, ms: ms})
	}
	pos.OccurredAt = base.Add(time.Duration(ms) * time.Millisecond)
	return false
}

func (ln *link) configAnswered() {
	ln.configWaitMu.Lock()
	ch := ln.configWait
	ln.configWaitMu.Unlock()
	if ch != nil {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func (ln *link) writeJSON(payload []byte) error {
	frame, err := n9m.AppendFrame(nil, payload)
	if err != nil {
		return err
	}
	return ln.write(frame)
}

func (ln *link) write(b []byte) error {
	ln.writeMu.Lock()
	defer ln.writeMu.Unlock()
	_ = ln.conn.SetWriteDeadline(time.Now().Add(writeWait))
	_, err := ln.conn.Write(b)
	return err
}

func (ln *link) close() {
	ln.doneOnce.Do(func() { close(ln.done) })
}
