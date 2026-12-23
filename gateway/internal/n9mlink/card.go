package n9mlink

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/assettrackhq/n9m"
)

// allChannelsSTORM is the CHANNEL value the recorder answered with every channel for:
// 65535 is accepted and answers the same as 31, without limiting the answer to the
// first five camera bits.
const allChannelsSTORM = 65535

// stormChannelMask turns the API's channel (0 means every camera) into the mask STORM
// takes: 65535 for all and the live bitmask for one camera.
func stormChannelMask(channel int) int {
	if channel <= 0 {
		return allChannelsSTORM
	}
	return n9m.ChannelMask(channel)
}

// CardClip is one segment the recorder's card holds, as /sd/list answers it. Channel
// is 1-based, matching the container's channels; From and To are UTC instants.
type CardClip struct {
	Channel   int       `json:"channel"`
	From      time.Time `json:"from"`
	To        time.Time `json:"to"`
	SizeBytes int64     `json:"sizeBytes"`
	Stream    int       `json:"stream"`
	Storage   int       `json:"storage"`
	ID        string    `json:"-"`
}

// CalendarDay is one day the card holds recordings on. Date is yyyymmdd and Flags is
// the rest of the recorder's string as sent.
type CalendarDay struct {
	Date  string `json:"date"`
	Flags string `json:"flags"`
}

// ErrNoRecording means the card has no recording for the requested channel and window.
var ErrNoRecording = errors.New("n9m: no recording for that window")

// maxCardDays bounds how many recorder-local days one card listing may ask about.
// The recorder answers QUERYFILELIST only when STARTTIME and ENDTIME fall on the same
// local day, so a listing is split into one order per day. The console asks for a day
// padded a day either side, three or four recorder-local days, so seven covers that
// with room to spare while keeping one listing from holding the control link through
// a long series of round trips.
const maxCardDays = 7

// ErrCardWindowTooLong means the requested window spans more recorder-local days than
// one listing may ask for.
var ErrCardWindowTooLong = errors.New("n9m: card window spans too many days")

// ErrClockUnknown means the recorder has not reported its clock offset (TIMEP.OFS)
// yet, so card times cannot be converted to or from its clock without guessing. It
// wraps ErrBusy so callers that already refuse a not-ready recorder as busy do too.
var ErrClockUnknown error = clockUnknownError{}

type clockUnknownError struct{}

func (clockUnknownError) Error() string { return "n9m: recorder clock offset not known yet" }
func (clockUnknownError) Unwrap() error { return ErrBusy }

// parseChannelOffset reads TIMEP.OFS from a CONFIGMODEL GET answer as minutes east
// of UTC. It reports false when the answer does not carry TIMEP.OFS, as the separate
// AR GET does not.
func parseChannelOffset(m *n9m.Message) (int, bool, error) {
	if m.Module != n9m.ModuleConfig || m.Operation != n9m.OpGet {
		return 0, false, fmt.Errorf("n9m: %s/%s is not a configuration answer", m.Module, m.Operation)
	}
	if len(bytes.TrimSpace(m.Parameter)) == 0 {
		return 0, false, nil
	}
	var top map[string]json.RawMessage
	if err := json.Unmarshal(m.Parameter, &top); err != nil {
		return 0, false, fmt.Errorf("n9m: decode configuration: %w", err)
	}
	mdvr := top
	if raw := bytes.TrimSpace(top["MDVR"]); len(raw) > 0 && raw[0] == '{' {
		var nested map[string]json.RawMessage
		if err := json.Unmarshal(raw, &nested); err != nil {
			return 0, false, fmt.Errorf("n9m: decode configuration MDVR: %w", err)
		}
		mdvr = nested
	}
	if ofs, ok, err := parseTimeOffset(mdvr["TIMEP"]); err != nil || ok {
		return ofs, ok, err
	}
	return parseTimeOffset(top["TIMEP"])
}

func parseTimeOffset(raw json.RawMessage) (int, bool, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] != '{' {
		return 0, false, nil
	}
	var timep struct {
		OFS *int `json:"OFS"`
	}
	if err := json.Unmarshal(raw, &timep); err != nil {
		return 0, false, fmt.Errorf("n9m: decode TIMEP: %w", err)
	}
	if timep.OFS == nil {
		return 0, false, nil
	}
	return *timep.OFS, true, nil
}

func (ln *link) setRecorderOffset(minutes int) {
	ln.clockMu.Lock()
	ln.recorderOffset = minutes
	ln.recorderClockOK = true
	ln.clockMu.Unlock()
}

func (ln *link) recorderClock() (int, bool) {
	if ln.clocks != nil {
		if off, ok := ln.clocks.Declared(ln.ident); ok {
			return int(off / time.Minute), true
		}
	}
	ln.clockMu.RLock()
	defer ln.clockMu.RUnlock()
	return ln.recorderOffset, ln.recorderClockOK
}

// recorderLocation returns the recorder's clock as a fixed zone. A recorder whose
// OFS has not arrived has no location rather than a guessed one.
func (ln *link) recorderLocation() (*time.Location, error) {
	offset, ok := ln.recorderClock()
	if !ok {
		return nil, ErrClockUnknown
	}
	// Assumption: TIMEP DST fields are not applied, so OFS is the whole recorder clock offset.
	return time.FixedZone("recorder", offset*60), nil
}

func stormFailure(operation string, m *n9m.Message) error {
	res, err := m.Result()
	if err != nil {
		return err
	}
	if res == nil {
		return fmt.Errorf("n9m: %s answer has no RESPONSE", operation)
	}
	if !res.OK() {
		return &RefusalError{Operation: operation, ErrorCode: res.ErrorCode, ErrorCause: res.ErrorCause}
	}
	return nil
}

// queryFileList asks STORM for the recordings in a window. The recorder answers only
// when both ends are on the same recorder-local day, so the window is split into local
// days, each day is asked with the existing paging, and the answers are merged.
// Caller holds identLock and gets the link again inside so a reconnect cannot leave
// the answer sent on a dead one.
func (s *Server) queryFileList(ctx context.Context, ident string, channel int, from, to time.Time) ([]CardClip, error) {
	s.liveMu.Lock()
	ln := s.links[ident]
	s.liveMu.Unlock()
	if ln == nil {
		return nil, ErrNotConnected
	}
	loc, err := ln.recorderLocation()
	if err != nil {
		return nil, err
	}
	days, err := splitCardDays(from, to, loc)
	if err != nil {
		return nil, err
	}
	var all []CardClip
	for _, day := range days {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		clips, err := s.queryFileListDay(ctx, ident, ln, channel, loc, day.from, day.to)
		if err != nil {
			return nil, err
		}
		all = append(all, clips...)
	}
	return mergeCardClips(all), nil
}

// cardDay is one recorder-local day clipped to the requested window.
type cardDay struct {
	from time.Time
	to   time.Time
}

// splitCardDays splits [from, to] into recorder-local days in order. Each day's
// window is 00:00:00..23:59:59 local clipped to [from, to], because the recorder
// writes whole seconds and answers only same-day windows.
func splitCardDays(from, to time.Time, loc *time.Location) ([]cardDay, error) {
	if from.IsZero() || to.IsZero() || to.Before(from) {
		return nil, fmt.Errorf("%w: invalid card window", n9m.ErrCommand)
	}
	localFrom, localTo := from.In(loc), to.In(loc)
	day := time.Date(localFrom.Year(), localFrom.Month(), localFrom.Day(), 0, 0, 0, 0, loc)
	lastDay := time.Date(localTo.Year(), localTo.Month(), localTo.Day(), 0, 0, 0, 0, loc)
	var days []cardDay
	for !day.After(lastDay) {
		if len(days) >= maxCardDays {
			return nil, fmt.Errorf("%w: at most %d days", ErrCardWindowTooLong, maxCardDays)
		}
		next := day.AddDate(0, 0, 1)
		start := from
		if day.After(start) {
			start = day
		}
		end := to
		dayEnd := next.Add(-time.Second)
		if dayEnd.Before(end) {
			end = dayEnd
		}
		days = append(days, cardDay{from: start, to: end})
		day = next
	}
	return days, nil
}

// queryFileListDay sends one QUERYFILELIST for one recorder-local day, keeping the
// existing paging for that day.
func (s *Server) queryFileListDay(ctx context.Context, ident string, ln *link, channel int,
	loc *time.Location, from, to time.Time) ([]CardClip, error) {
	serial := ln.nextSerial()
	payload, err := n9m.QueryFileList(ln.session, serial, stormChannelMask(channel),
		n9m.FormatTime(from.In(loc)), n9m.FormatTime(to.In(loc)))
	if err != nil {
		return nil, err
	}
	pages, err := ln.askStormPages(ctx, serial, payload)
	if err != nil {
		if errors.Is(err, errLinkClosed) {
			s.liveMu.Lock()
			current := s.links[ident]
			s.liveMu.Unlock()
			if current == nil {
				return nil, ErrNotConnected
			}
		}
		return nil, err
	}
	return parseFileListPages(pages, loc, channel)
}

// mergeCardClips drops exact repeats of one file listed on two days because it runs
// past midnight, keeping distinct files that only share a channel and start (main and
// sub streams, or two segments starting together), and sorts the result in time order.
func mergeCardClips(clips []CardClip) []CardClip {
	type key struct {
		channel int
		from    time.Time
		to      time.Time
		stream  int
		size    int64
	}
	seen := make(map[key]struct{}, len(clips))
	out := make([]CardClip, 0, len(clips))
	for _, clip := range clips {
		k := key{
			channel: clip.Channel,
			from:    clip.From.UTC(),
			to:      clip.To.UTC(),
			stream:  clip.Stream,
			size:    clip.SizeBytes,
		}
		if _, ok := seen[k]; ok {
			continue
		}
		seen[k] = struct{}{}
		out = append(out, clip)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].From.Equal(out[j].From) {
			return out[i].To.Before(out[j].To)
		}
		return out[i].From.Before(out[j].From)
	})
	return out
}

func parseFileListPages(pages []*n9m.Message, loc *time.Location, wantChannel int) ([]CardClip, error) {
	var out []CardClip
	for _, m := range pages {
		clips, err := parseFileListPage(m, loc, wantChannel)
		if err != nil {
			return nil, err
		}
		out = append(out, clips...)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].From.Equal(out[j].From) {
			return out[i].To.Before(out[j].To)
		}
		return out[i].From.Before(out[j].From)
	})
	return out, nil
}

func parseFileListPage(m *n9m.Message, loc *time.Location, wantChannel int) ([]CardClip, error) {
	if err := stormFailure(n9m.OpQueryFileList, m); err != nil {
		return nil, err
	}
	var r struct {
		Record        []string `json:"RECORD"`
		RecordChannel []int    `json:"RECORDCHANNEL"`
		RecordID      []string `json:"RECORDID"`
		RecordSize    []int64  `json:"RECORDSIZE"`
		FileType      []int    `json:"FILETYPE"`
		Lock          []int    `json:"LOCK"`
		At            []int    `json:"AT"`
		StampID       []int    `json:"STAMPID"`
		StreamType    []int    `json:"STREAMTYPE"`
	}
	if err := json.Unmarshal(m.Response, &r); err != nil {
		return nil, fmt.Errorf("n9m: decode QUERYFILELIST answer: %w", err)
	}
	n := len(r.Record)
	if len(r.RecordChannel) < n || len(r.RecordID) < n || len(r.RecordSize) < n || len(r.StreamType) < n {
		return nil, errors.New("n9m: QUERYFILELIST answer has parallel arrays of different lengths")
	}
	out := make([]CardClip, 0, n)
	for i, span := range r.Record {
		parts := strings.Split(span, "-")
		if len(parts) != 2 || len(parts[0]) != 14 || len(parts[1]) != 14 {
			return nil, fmt.Errorf("n9m: QUERYFILELIST record %q is not start-end", span)
		}
		from, err := n9m.ParseTime(parts[0], loc)
		if err != nil {
			return nil, err
		}
		to, err := n9m.ParseTime(parts[1], loc)
		if err != nil {
			return nil, err
		}
		if to.Before(from) {
			return nil, fmt.Errorf("n9m: QUERYFILELIST record %q ends before it starts", span)
		}
		channel := r.RecordChannel[i] + 1
		if r.RecordChannel[i] < 0 || channel < 1 || channel > 31 {
			return nil, fmt.Errorf("n9m: QUERYFILELIST record channel %d is out of range", r.RecordChannel[i])
		}
		if wantChannel > 0 && channel != wantChannel {
			continue
		}
		storage := 0
		out = append(out, CardClip{
			Channel:   channel,
			From:      from.UTC(),
			To:        to.UTC(),
			SizeBytes: r.RecordSize[i],
			Stream:    r.StreamType[i],
			Storage:   storage,
			ID:        r.RecordID[i],
		})
	}
	return out, nil
}

// ListCard returns the recordings on the card in a window, for /sd/list. Channel 0 asks
// for every camera, matching the JT/T 0x9205 query.
func (s *Server) ListCard(ctx context.Context, ident string, channel int, from, to time.Time) ([]CardClip, error) {
	lock := s.identLock(ident)
	lock.Lock()
	defer lock.Unlock()
	return s.queryFileList(ctx, ident, channel, from, to)
}

// Calendar asks which days hold recordings. It is the typed form of GETCALENDAR; the
// control API has no calendar route of its own yet.
func (s *Server) Calendar(ctx context.Context, ident string, channel int, at time.Time) ([]CalendarDay, error) {
	lock := s.identLock(ident)
	lock.Lock()
	defer lock.Unlock()
	s.liveMu.Lock()
	ln := s.links[ident]
	s.liveMu.Unlock()
	if ln == nil {
		return nil, ErrNotConnected
	}
	offset, ok := ln.recorderClock()
	if !ok {
		return nil, ErrClockUnknown
	}
	serial := ln.nextSerial()
	payload := n9m.GetCalendar(ln.session, serial, stormChannelMask(channel), offset)
	answer, err := ln.askStorm(ctx, serial, payload)
	if err != nil {
		if errors.Is(err, errLinkClosed) {
			s.liveMu.Lock()
			current := s.links[ident]
			s.liveMu.Unlock()
			if current == nil {
				return nil, ErrNotConnected
			}
		}
		return nil, err
	}
	if err := stormFailure(n9m.OpGetCalendar, answer); err != nil {
		return nil, err
	}
	var r struct {
		Calendar []string `json:"CALENDER"`
	}
	if err := json.Unmarshal(answer.Response, &r); err != nil {
		return nil, fmt.Errorf("n9m: decode GETCALENDAR answer: %w", err)
	}
	days := make([]CalendarDay, 0, len(r.Calendar))
	for _, entry := range r.Calendar {
		if len(entry) < 8 {
			return nil, fmt.Errorf("n9m: GETCALENDAR day %q is not yyyymmdd plus flags", entry)
		}
		days = append(days, CalendarDay{Date: entry[:8], Flags: entry[8:]})
	}
	return days, nil
}
