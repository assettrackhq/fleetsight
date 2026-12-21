package n9mlink

import (
	"bytes"
	"encoding/json"
	"fmt"

	"github.com/assettrackhq/n9m"
)

// channelFPS is the configured frame rate of one channel per stream. Zero means
// the device did not report it.
type channelFPS struct {
	main float64
	sub  float64
}

// channelARConfigRequest asks for the sub stream encoder parameters in their own
// CONFIGMODEL GET. AR goes separately from the MAIN+TIMEP+DOSD request so a firmware
// that refuses the AR group cannot cost the main stream rates.
func channelARConfigRequest(session string) ([]byte, error) {
	type parameter struct {
		MDVR struct {
			AR string `json:"AR"`
		} `json:"MDVR"`
	}
	var p parameter
	p.MDVR.AR = "?"
	return json.Marshal(struct {
		Module    string    `json:"MODULE"`
		Operation string    `json:"OPERATION"`
		Parameter parameter `json:"PARAMETER"`
		Session   string    `json:"SESSION"`
	}{
		Module:    n9m.ModuleConfig,
		Operation: n9m.OpGet,
		Parameter: p,
		Session:   session,
	})
}

// parsedChannelFPS is one CONFIGMODEL GET answer split into its streams. A stream
// whose array could not be decoded is ignored on its own, keeping any error so the
// caller can log it without dropping the other stream.
type parsedChannelFPS struct {
	main, sub       map[int]float64
	mainErr, subErr error
}

// parseChannelFPS reads the configured frame rates of both streams from a
// CONFIGMODEL GET answer. A stream whose array is undecodable is left nil.
func parseChannelFPS(m *n9m.Message) (main, sub map[int]float64, err error) {
	parsed, err := parseChannelFPSResult(m)
	if err != nil {
		return nil, nil, err
	}
	return parsed.main, parsed.sub, nil
}

// parseChannelFPSResult reads MAIN and the sub stream array independently. The
// arrays are indexed by channel position (0 is channel 1), not by LCN: the recorder
// reports LCN 1 for several MAIN entries, so using it overwrites channel 1 with
// another camera's rate and leaves later channels unknown.
func parseChannelFPSResult(m *n9m.Message) (parsedChannelFPS, error) {
	var out parsedChannelFPS
	if m.Module != n9m.ModuleConfig || m.Operation != n9m.OpGet {
		return out, fmt.Errorf("n9m: %s/%s is not a configuration answer", m.Module, m.Operation)
	}
	if len(bytes.TrimSpace(m.Parameter)) == 0 {
		return out, nil
	}
	var top map[string]json.RawMessage
	if err := json.Unmarshal(m.Parameter, &top); err != nil {
		return out, fmt.Errorf("n9m: decode configuration: %w", err)
	}
	mdvr := top
	if raw := bytes.TrimSpace(top["MDVR"]); len(raw) > 0 && raw[0] == '{' {
		var nested map[string]json.RawMessage
		if err := json.Unmarshal(raw, &nested); err != nil {
			return out, fmt.Errorf("n9m: decode configuration MDVR: %w", err)
		}
		mdvr = nested
	}

	mainRaw := mdvr["MAIN"]
	if len(bytes.TrimSpace(mainRaw)) == 0 || bytes.TrimSpace(mainRaw)[0] != '[' {
		mainRaw = top["MAIN"]
	}
	out.main, out.mainErr = decodeRateArray(mainRaw)
	if out.mainErr != nil {
		out.main = nil
		out.mainErr = fmt.Errorf("decode MAIN: %w", out.mainErr)
	}
	out.sub, out.subErr = decodeSubRates(mdvr, top)
	return out, nil
}

// decodeSubRates reads the sub stream array from an AR-VEC array or the VEC array
// inside an AR group, at the MDVR level or the top level of PARAMETER.
func decodeSubRates(mdvr, top map[string]json.RawMessage) (map[int]float64, error) {
	candidates := []json.RawMessage{
		mdvr["AR-VEC"], top["AR-VEC"],
		mdvr["AR.VEC"], top["AR.VEC"],
		mdvr["AR"], top["AR"],
	}
	var firstErr error
	for _, raw := range candidates {
		raw = bytes.TrimSpace(raw)
		if len(raw) == 0 {
			continue
		}
		var rates map[int]float64
		var err error
		switch raw[0] {
		case '[':
			rates, err = decodeRateArray(raw)
		case '{':
			rates, err = decodeARVEC(raw)
		default:
			continue
		}
		if err != nil {
			if firstErr == nil {
				firstErr = fmt.Errorf("decode AR.VEC: %w", err)
			}
			continue
		}
		if len(rates) > 0 {
			return rates, nil
		}
	}
	return nil, firstErr
}

// decodeRateArray decodes a MAIN or VEC array into rates keyed by channel. LCN is
// used when every entry names a distinct positive channel, including entries with no
// positive rate, which keeps sparse answers from older firmware working; the real
// MAIN array repeats LCN 1 across several cameras, so there the array position
// (0 is channel 1) is the channel. A placeholder echo ("?") or null is not an
// answer and yields no rates.
func decodeRateArray(raw json.RawMessage) (map[int]float64, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] != '[' {
		return nil, nil
	}
	var entries []struct {
		LCN int     `json:"LCN"`
		FR  float64 `json:"FR"`
	}
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil, err
	}
	byLCN := make(map[int]float64, len(entries))
	seenLCN := make(map[int]struct{}, len(entries))
	lcnUsable := true
	for _, e := range entries {
		if e.LCN <= 0 {
			lcnUsable = false
			break
		}
		if _, dup := seenLCN[e.LCN]; dup {
			lcnUsable = false
			break
		}
		seenLCN[e.LCN] = struct{}{}
		if e.FR > 0 {
			byLCN[e.LCN] = e.FR
		}
	}
	if lcnUsable && len(byLCN) > 0 {
		return byLCN, nil
	}
	rates := make(map[int]float64, len(entries))
	for i, e := range entries {
		if e.FR > 0 {
			rates[i+1] = e.FR
		}
	}
	return rates, nil
}

// decodeARVEC reads the VEC array out of an AR group answer.
func decodeARVEC(raw json.RawMessage) (map[int]float64, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] != '{' {
		return nil, nil
	}
	var ar map[string]json.RawMessage
	if err := json.Unmarshal(raw, &ar); err != nil {
		return nil, err
	}
	return decodeRateArray(ar["VEC"])
}

func (ln *link) setFPS(main, sub map[int]float64) {
	if len(main) == 0 && len(sub) == 0 {
		return
	}
	ln.fpsMu.Lock()
	defer ln.fpsMu.Unlock()
	if ln.fps == nil {
		ln.fps = map[int]channelFPS{}
	}
	for ch, fps := range main {
		if ch > 0 && fps > 0 {
			r := ln.fps[ch]
			r.main = fps
			ln.fps[ch] = r
		}
	}
	for ch, fps := range sub {
		if ch > 0 && fps > 0 {
			r := ln.fps[ch]
			r.sub = fps
			ln.fps[ch] = r
		}
	}
}

// fpsFor returns the main stream frame rate of a channel.
func (ln *link) fpsFor(channel int) float64 {
	return ln.fpsForStream(channel, false)
}

// fpsForStream returns the configured frame rate for the stream a session asks
// for. A sub rate the device did not report falls back to the main rate, which is
// what sub sessions used before the streams were told apart; an unknown channel
// stays zero so the presentation clock uses its default.
func (ln *link) fpsForStream(channel int, sub bool) float64 {
	ln.fpsMu.RLock()
	defer ln.fpsMu.RUnlock()
	r := ln.fps[channel]
	if sub {
		if r.sub > 0 {
			return r.sub
		}
		return r.main
	}
	return r.main
}

// channelFPSFor is the same choice over freshly received config maps.
func channelFPSFor(main, sub map[int]float64, channel int, subStream bool) float64 {
	if subStream {
		if fps := sub[channel]; fps > 0 {
			return fps
		}
		return main[channel]
	}
	return main[channel]
}
