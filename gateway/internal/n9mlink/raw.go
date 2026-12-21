package n9mlink

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/assettrackhq/n9m"
)

const maxCaptureBytes = 64 << 20

// ErrRawBusy means another raw diagnostic command is already waiting on the recorder.
var ErrRawBusy = fmt.Errorf("n9m: a raw command is already waiting on this recorder")

// RawResult is what Raw sent and what came back during its wait, plus the path of a
// capture a media connection will write to when one was registered.
type RawResult struct {
	Sent     json.RawMessage
	Reply    json.RawMessage
	Messages []json.RawMessage
	Capture  string
}

// rawTap collects a copy of every JSON payload a link reads while a Raw call waits.
type rawTap struct {
	mu   sync.Mutex
	msgs [][]byte
}

func (t *rawTap) add(payload []byte) {
	t.mu.Lock()
	t.msgs = append(t.msgs, append([]byte(nil), payload...))
	t.mu.Unlock()
}

func (t *rawTap) take() [][]byte {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := t.msgs
	t.msgs = nil
	return out
}

func (ln *link) startRaw(tap *rawTap) bool {
	ln.rawMu.Lock()
	defer ln.rawMu.Unlock()
	if ln.rawWait != nil {
		return false
	}
	ln.rawWait = tap
	return true
}

func (ln *link) endRaw(tap *rawTap) {
	ln.rawMu.Lock()
	if ln.rawWait == tap {
		ln.rawWait = nil
	}
	ln.rawMu.Unlock()
}

func (ln *link) tap(payload []byte) {
	ln.rawMu.Lock()
	tap := ln.rawWait
	ln.rawMu.Unlock()
	if tap != nil {
		tap.add(payload)
	}
}

// captureRequest is one pending media stream name registered by Raw.
type captureRequest struct {
	ident     string
	sessionID string
	path      string
	capture   time.Duration
}

func rawPayload(session, module, operation string, parameter json.RawMessage) ([]byte, error) {
	var b bytes.Buffer
	writeString := func(s string) error {
		v, err := json.Marshal(s)
		if err != nil {
			return err
		}
		b.Write(v)
		return nil
	}
	b.WriteString(`{"MODULE":`)
	if err := writeString(module); err != nil {
		return nil, err
	}
	b.WriteString(`,"OPERATION":`)
	if err := writeString(operation); err != nil {
		return nil, err
	}
	b.WriteString(`,"SESSION":`)
	if err := writeString(session); err != nil {
		return nil, err
	}
	if len(parameter) > 0 {
		b.WriteString(`,"PARAMETER":`)
		b.Write(parameter)
	}
	b.WriteByte('}')
	return b.Bytes(), nil
}

// Raw sends one diagnostic N9M command to a recorder and returns the raw JSON of the
// response whose OPERATION matches, and every other JSON payload it read during wait.
// A parameter with a string STREAMNAME and capture above zero registers that name for
// a media connection, which is written to a file in the background.
func (s *Server) Raw(ctx context.Context, ident, module, operation string, parameter json.RawMessage, wait, capture time.Duration) (RawResult, error) {
	s.liveMu.Lock()
	ln := s.links[ident]
	s.liveMu.Unlock()
	if ln == nil {
		return RawResult{}, ErrNotConnected
	}

	tap := &rawTap{}
	if !ln.startRaw(tap) {
		return RawResult{}, ErrRawBusy
	}
	defer ln.endRaw(tap)

	// Hold the recorder's command lock for the whole wait, just as Live holds it
	// around its orders, so a raw reply cannot resolve a live waiter's operation.
	lock := s.identLock(ident)
	lock.Lock()
	defer lock.Unlock()

	var streamName string
	if len(parameter) > 0 && capture > 0 {
		var p struct {
			StreamName string `json:"STREAMNAME"`
		}
		if err := json.Unmarshal(parameter, &p); err == nil {
			streamName = p.StreamName
		}
	}
	var capturePath string
	var pending *captureRequest
	if streamName != "" && capture > 0 {
		path, err := s.createCaptureFile(ident, operation)
		if err != nil {
			return RawResult{}, err
		}
		capturePath = path
		pending = &captureRequest{
			ident: ident, sessionID: ln.session, path: capturePath, capture: capture,
		}
		s.liveMu.Lock()
		old := s.pendingCaptures[streamName]
		s.pendingCaptures[streamName] = pending
		s.liveMu.Unlock()
		if old != nil && old != pending {
			_ = os.Remove(old.path)
		}
		ttl := wait + capture
		if ttl > 0 {
			time.AfterFunc(ttl, func() {
				removed := false
				s.liveMu.Lock()
				if s.pendingCaptures[streamName] == pending {
					delete(s.pendingCaptures, streamName)
					removed = true
				}
				s.liveMu.Unlock()
				if removed {
					_ = os.Remove(pending.path)
				}
			})
		}
	}

	payload, err := rawPayload(ln.session, module, operation, parameter)
	if err != nil {
		s.dropCapture(streamName, pending)
		return RawResult{}, err
	}
	if err := ln.writeJSON(payload); err != nil {
		s.dropCapture(streamName, pending)
		return RawResult{Sent: payload}, err
	}

	if wait > 0 {
		timer := time.NewTimer(wait)
		select {
		case <-timer.C:
		case <-ctx.Done():
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			s.dropCapture(streamName, pending)
			return RawResult{Sent: payload, Capture: capturePath}, ctx.Err()
		case <-ln.done:
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
		}
	}

	out := RawResult{
		Sent:     payload,
		Messages: []json.RawMessage{},
		Capture:  capturePath,
	}
	for _, raw := range tap.take() {
		var env struct {
			Operation string          `json:"OPERATION"`
			Response  json.RawMessage `json:"RESPONSE"`
		}
		_ = json.Unmarshal(raw, &env)
		if out.Reply == nil && env.Operation == operation && len(env.Response) > 0 {
			out.Reply = json.RawMessage(raw)
			continue
		}
		out.Messages = append(out.Messages, json.RawMessage(raw))
	}
	return out, nil
}

func captureNamePart(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') {
			b.WriteByte(c)
		}
	}
	return b.String()
}

// createCaptureFile makes the capture's unique file in n9m-probe before Raw returns,
// so concurrent captures in one second never truncate each other.
func (s *Server) createCaptureFile(ident, operation string) (string, error) {
	dir := filepath.Join(s.opts.MediaDir, "n9m-probe")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	pattern := fmt.Sprintf("n9m-%s-%s-*.bin", captureNamePart(ident), captureNamePart(operation))
	f, err := os.CreateTemp(dir, pattern)
	if err != nil {
		return "", err
	}
	name := f.Name()
	if err := f.Close(); err != nil {
		_ = os.Remove(name)
		return "", err
	}
	absDir, err := filepath.Abs(dir)
	if err != nil {
		_ = os.Remove(name)
		return "", err
	}
	absName, err := filepath.Abs(name)
	if err != nil {
		_ = os.Remove(name)
		return "", err
	}
	rel, err := filepath.Rel(absDir, absName)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		_ = os.Remove(name)
		return "", fmt.Errorf("n9m: capture path %q is outside %q", name, dir)
	}
	return name, nil
}

func (s *Server) dropCapture(name string, req *captureRequest) {
	if req == nil {
		return
	}
	removed := false
	s.liveMu.Lock()
	if s.pendingCaptures[name] == req {
		delete(s.pendingCaptures, name)
		removed = true
	}
	s.liveMu.Unlock()
	if removed {
		_ = os.Remove(req.path)
	}
}

func (s *Server) claimCapture(name, sessionID string) (*captureRequest, bool) {
	s.liveMu.Lock()
	req := s.pendingCaptures[name]
	if req == nil {
		s.liveMu.Unlock()
		return nil, false
	}
	delete(s.pendingCaptures, name)
	ok := req.sessionID == sessionID && s.links[req.ident] != nil && s.opts.Allow.AllowsN9M(req.ident)
	s.liveMu.Unlock()
	if !ok {
		_ = os.Remove(req.path)
		return nil, false
	}
	return req, true
}

// captureMedia admits one probe media connection, answers the handshake like live,
// and copies its raw bytes to the registered file until the capture window ends or
// 64 MiB arrive.
func (s *Server) captureMedia(c net.Conn, br *bufio.Reader, m *n9m.Message, name string, req *captureRequest) {
	ack, err := n9m.AppendFrame(nil, n9m.AckCreateStream(m.Session, name))
	if err != nil {
		return
	}
	addr := c.RemoteAddr().String()
	s.gate.Admit(addr)
	s.conns.Name(addr, req.ident)
	_ = c.SetWriteDeadline(time.Now().Add(writeWait))
	if _, err := c.Write(ack); err != nil {
		return
	}
	if err := os.MkdirAll(filepath.Dir(req.path), 0o755); err != nil {
		return
	}
	f, err := os.OpenFile(req.path, os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	_ = c.SetReadDeadline(time.Now().Add(req.capture))
	_, _ = io.Copy(f, io.LimitReader(br, maxCaptureBytes))
}
