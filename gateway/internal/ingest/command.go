package ingest

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/assettrackhq/jt808"

	"github.com/assettrackhq/fleetsight/gateway/internal/device"
)

func (s *Server) Do(ctx context.Context, ident string, c device.Command) (device.Answer, error) {
	// Quietly: the router asks every listener, and only one of them holds the ident.
	if s.jt.Session(ident) == nil {
		return device.Answer{}, device.ErrNotConnected
	}
	var (
		text string
		rtt  int
	)
	switch c.Name {
	case "reboot":
		var err error
		if _, rtt, err = s.ask(ctx, ident, jt808.MsgControl, jt808.Control{Command: jt808.ControlReset}.AppendBody(nil)); err != nil {
			return device.Answer{}, err
		}

	case "position.request":
		var err error
		if _, rtt, err = s.ask(ctx, ident, jt808.MsgID(0x8201), nil, jt808.MsgID(0x0201)); err != nil {
			return device.Answer{}, err
		}

	case "config.get":
		var k device.Keys
		if err := c.Decode(&k); err != nil {
			return device.Answer{}, err
		}
		ids := make([]uint32, 0, len(k.Keys))
		for _, key := range k.Keys {
			id, err := strconv.ParseUint(key, 0, 32)
			if err != nil {
				return device.Answer{}, fmt.Errorf("%w: parameter %q: %v", device.ErrInvalid, key, err)
			}
			ids = append(ids, uint32(id))
		}
		msg, took, err := s.ask(ctx, ident, jt808.MsgQuerySomeParams, jt808.QuerySomeParameters{IDs: ids}.AppendBody(nil), jt808.MsgParameterList)
		if err != nil {
			return device.Answer{}, err
		}
		rtt = took
		list, err := formatParams(msg)
		if err != nil {
			return device.Answer{}, err
		}
		text = list

	default:
		return device.Answer{}, device.ErrUnsupported
	}
	return device.Answer{Text: text, RttMs: rtt}, nil
}

// ask is Ask in the neutral errors, timed, with a general reply that says no as ErrRefused.
func (s *Server) ask(ctx context.Context, ident string, id jt808.MsgID, body []byte, want ...jt808.MsgID) (*jt808.Message, int, error) {
	start := time.Now()
	msg, err := s.Ask(ctx, ident, id, body, want...)
	rtt := int(time.Since(start).Milliseconds())
	if errors.Is(err, ErrNotConnected) {
		return nil, rtt, device.ErrNotConnected
	}
	if err != nil {
		return nil, rtt, err
	}
	var reply jt808.GeneralReply
	if msg.Header.ID == jt808.MsgTerminalReply && reply.Decode(msg.Body) == nil && reply.Result != jt808.ResultOK {
		return nil, rtt, fmt.Errorf("%w: %s answered result %d", device.ErrRefused, id, reply.Result)
	}
	return msg, rtt, nil
}

func formatParams(msg *jt808.Message) (string, error) {
	var list jt808.ParameterList
	if err := list.Decode(msg.Body); err != nil {
		return "", err
	}
	parts := make([]string, 0, len(list.Params))
	for _, p := range list.Params {
		value := string(p.Value)
		if n, ok := number(p.Value); ok {
			value = strconv.FormatUint(uint64(n), 10)
		}
		parts = append(parts, fmt.Sprintf("0x%04x:%s", p.ID, value))
	}
	return strings.Join(parts, ";"), nil
}

func number(v []byte) (uint32, bool) {
	switch len(v) {
	case 1:
		return uint32(v[0]), true
	case 2:
		return uint32(binary.BigEndian.Uint16(v)), true
	case 4:
		return binary.BigEndian.Uint32(v), true
	}
	return 0, false
}
