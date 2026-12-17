package session

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

// rig is a book whose sink posts to a platform kept in memory, on a clock the test moves.
type rig struct {
	book *Book
	at   time.Time

	mu    sync.Mutex
	got   contract.Batch
	drain func()
}

func newRig(t *testing.T) *rig {
	t.Helper()
	r := &rig{at: time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)}
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		var b contract.Batch
		if err := json.NewDecoder(req.Body).Decode(&b); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		r.mu.Lock()
		r.got.Health = append(r.got.Health, b.Health...)
		r.got.Log = append(r.got.Log, b.Log...)
		r.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(ts.Close)

	out := sink.New(sink.Options{URL: ts.URL, Interval: time.Hour})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { out.Run(ctx); close(done) }()
	r.drain = func() { cancel(); <-done }
	t.Cleanup(r.drain)

	r.book = New(out, time.Minute, func() time.Time { return r.at })
	return r
}

// sent stops the sink, which posts everything still queued, and returns what reached the platform.
func (r *rig) sent() contract.Batch {
	r.drain()
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.got
}

func offlines(b contract.Batch, ident string) int {
	n := 0
	for _, h := range b.Health {
		if h.Ident == ident && h.Online != nil && !*h.Online {
			n++
		}
	}
	return n
}

func closedWith(b contract.Batch, ident string) []string {
	var out []string
	for _, e := range b.Log {
		if e.Ident == ident && e.Event == "session.closed" {
			out = append(out, e.Reason)
		}
	}
	return out
}

func TestEveryListenerWritesIntoOneBook(t *testing.T) {
	r := newRig(t)
	cams := r.book.Door("jt808", func() bool { return false })
	trackers := r.book.Door("teltonika", func() bool { return false })
	cams.Opened("a", "1001", "10.0.0.1:1", "2019", contract.Health{})
	trackers.Opened("b", "3520", "10.0.0.2:1", "", contract.Health{})

	got := r.book.Devices()
	if len(got) != 2 || got[0].Protocol != "jt808" || got[1].Protocol != "teltonika" || got[0].Version != "2019" {
		t.Fatalf("one book holds both listeners' devices, in ident order: %+v", got)
	}
	if !r.book.Has("jt808", "1001") || r.book.Has("jt808", "3520") {
		t.Fatal("Has must answer for the protocol asked, not any device with that ident")
	}
}

// A media header holds the last twelve digits of an ident, and only an 808 camera streams.
func TestAMediaSenderIsTheCameraItsDigitsEndOnly(t *testing.T) {
	r := newRig(t)
	cams := r.book.Door("jt808", func() bool { return false })
	trackers := r.book.Door("teltonika", func() bool { return false })
	cams.Opened("a", "013800138000", "10.0.0.1:1", "", contract.Health{})
	cams.Opened("b", "862123013900139000", "10.0.0.2:1", "", contract.Health{})
	trackers.Opened("c", "777013700137000", "10.0.0.3:1", "", contract.Health{})

	for sim, want := range map[string]string{
		"013800138000": "013800138000",
		"013900139000": "862123013900139000",
		"013700137000": "013700137000",
	} {
		if got := r.book.ForSIM(sim); got != want {
			t.Errorf("ForSIM(%s) = %s, want %s", sim, got, want)
		}
	}
}

// A device that reconnects before its old socket is noticed has two sessions; the old one
// closing must neither remove the new record nor tell the platform the device left.
func TestAClosingSessionAnswersOnlyForTheRecordItOwns(t *testing.T) {
	r := newRig(t)
	d := r.book.Door("jt808", func() bool { return false })
	d.Opened("old", "1001", "a", "", contract.Health{})
	if replaced := d.Opened("new", "1001", "b", "", contract.Health{}); replaced != "old" {
		t.Fatalf("Opened must hand back the session it replaces, got %v", replaced)
	}

	d.Closed("old", "1001", io.EOF)
	if r.book.Len() != 1 {
		t.Fatal("the old session removed the new session's record")
	}
	d.Closed("new", "1001", io.EOF)
	if r.book.Len() != 0 {
		t.Fatal("the owning session must remove its record")
	}
	d.Closed("new", "1001", io.EOF)
	d.Count("new", "1001", 1, 1)
	if r.book.Len() != 0 {
		t.Fatal("a count from a closed session brought the device back")
	}

	b := r.sent()
	if n := offlines(b, "1001"); n != 1 {
		t.Fatalf("want one offline report, for the session that owned the record, got %d", n)
	}
	if reasons := closedWith(b, "1001"); len(reasons) != 3 || reasons[0] != "replaced" || reasons[2] == "replaced" {
		t.Fatalf("only the session that was replaced is logged as replaced: %v", reasons)
	}
}

func TestTrafficIsReportedOncePerActivityReport(t *testing.T) {
	r := newRig(t)
	d := r.book.Door("howen", func() bool { return false })
	d.Opened("s", "R1", "a", "", contract.Health{})
	for range 5 {
		r.at = r.at.Add(10 * time.Second)
		d.Active("s", "R1")
	}
	r.at = r.at.Add(15 * time.Second)
	d.Active("s", "R1")
	d.Count("s", "R1", 3, 1)

	dev := r.book.Devices()[0]
	if !dev.LastSeen.Equal(r.at) || dev.Positions != 3 || dev.Events != 1 {
		t.Fatalf("every message moves LastSeen and the counts: %+v", dev)
	}
	reports := 0
	for _, h := range r.sent().Health {
		if h.Online == nil && h.LastActiveAt != nil {
			reports++
		}
	}
	if reports != 1 {
		t.Fatalf("65 s of traffic with a one-minute report: want one report, got %d", reports)
	}
}

// The gateway going down is not every device going offline: they are still in their vehicles.
func TestAGatewayShutdownReportsNobodyOffline(t *testing.T) {
	r := newRig(t)
	d := r.book.Door("jt808", func() bool { return true })
	d.Opened("s", "1001", "a", "", contract.Health{})
	d.Closed("s", "1001", errors.New("use of closed network connection"))

	b := r.sent()
	if offlines(b, "1001") != 0 {
		t.Fatal("a shutdown reported the device offline")
	}
	if reasons := closedWith(b, "1001"); len(reasons) != 1 || reasons[0] != "gateway_restart" {
		t.Fatalf("want one gateway_restart entry, got %v", reasons)
	}
}

// An old socket that has not noticed it was replaced still delivers what it had in flight; that
// is not the new session's traffic.
func TestAReplacedSessionsTrafficIsNotTheNewOnes(t *testing.T) {
	r := newRig(t)
	d := r.book.Door("howen", func() bool { return false })
	channels := 4
	d.Opened("old", "R1", "a", "", contract.Health{})
	d.Opened("new", "R1", "b", "", contract.Health{VideoChannels: &channels})
	seen := r.book.Devices()[0].LastSeen
	r.at = r.at.Add(2 * time.Minute)
	d.Active("old", "R1")
	d.Count("old", "R1", 5, 5)

	if dev := r.book.Devices()[0]; dev.Positions != 0 || dev.Events != 0 || !dev.LastSeen.Equal(seen) {
		t.Fatalf("the replaced session moved the new one's record: %+v", dev)
	}
	var last contract.Health
	for _, h := range r.sent().Health {
		if h.Online != nil && *h.Online {
			last = h
		}
	}
	if last.VideoChannels == nil || *last.VideoChannels != 4 {
		t.Fatalf("what the listener learnt at the door goes out with the online report: %+v", last)
	}
}

// A device that drops and redials at once: whatever the interleaving, the last thing the
// platform hears is that it is online.
func TestAReconnectRacingACloseEndsOnline(t *testing.T) {
	for i := range 50 {
		r := newRig(t)
		d := r.book.Door("jt808", func() bool { return false })
		ident := "10" + strconv.Itoa(i)
		d.Opened("old", ident, "a", "", contract.Health{})
		done := make(chan struct{})
		go func() { d.Closed("old", ident, io.EOF); close(done) }()
		d.Opened("new", ident, "b", "", contract.Health{})
		<-done

		var last *bool
		for _, h := range r.sent().Health {
			if h.Online != nil {
				last = h.Online
			}
		}
		if last == nil || !*last {
			t.Fatalf("run %d: a connected device was last reported offline", i)
		}
	}
}

// A throttled activity report is queued under the book's lock, so it cannot land after the
// offline report of the same session and revive a departed device on the platform.
func TestAnActivityReportCannotFollowTheOfflineReport(t *testing.T) {
	r := newRig(t)
	d := r.book.Door("jt808", func() bool { return false })
	var mu sync.Mutex
	var hookOn bool
	var hookCh chan struct{}
	r.book.now = func() time.Time {
		mu.Lock()
		ch := hookCh
		if hookOn {
			hookOn, hookCh = false, nil
		}
		mu.Unlock()
		if ch != nil {
			select {
			case ch <- struct{}{}:
			default:
			}
		}
		return r.at
	}
	for i := range 500 {
		ident := "7" + strconv.Itoa(1000+i)
		d.Opened("s", ident, "a", "", contract.Health{})
		r.at = r.at.Add(2 * time.Minute)
		started := make(chan struct{}, 1)
		mu.Lock()
		hookOn, hookCh = true, started
		mu.Unlock()
		done := make(chan struct{})
		go func() {
			<-started
			d.Closed("s", ident, io.EOF)
			close(done)
		}()
		d.Active("s", ident)
		<-done
	}

	b := r.sent()
	offlineAt := map[string]int{}
	for i, h := range b.Health {
		if h.Online != nil && !*h.Online {
			offlineAt[h.Ident] = i
		}
	}
	for i, h := range b.Health {
		if h.Online != nil || h.LastActiveAt == nil {
			continue
		}
		if off, ok := offlineAt[h.Ident]; ok && i > off {
			t.Fatalf("activity report for %s queued after its offline report", h.Ident)
		}
	}
}
