package meter

import (
	"io"
	"net"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/contract"
)

type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

func TestFlushSendsRunningTotalsThatGrewAndSurvivesARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.json")
	c := &clock{time.Date(2026, 12, 10, 23, 0, 0, 0, time.UTC)}
	m := Open(path, c.now)

	m.Add("cam-a", 100)
	m.Add("cam-a", 50)
	m.Add("cam-b", 7)
	want := []contract.Usage{{Ident: "cam-a", Day: "2026-12-10", Bytes: 150}, {Ident: "cam-b", Day: "2026-12-10", Bytes: 7}}
	if got := m.Flush(); !reflect.DeepEqual(got, want) {
		t.Fatalf("first flush = %v, want %v", got, want)
	}
	if got := m.Flush(); len(got) != 0 {
		t.Fatalf("nothing grew, flush = %v", got)
	}

	// A restart carries on from the saved total: the platform keeps the larger number,
	// so starting from zero would be ignored until it overtook what was already sent.
	m = Open(path, c.now)
	m.Add("cam-a", 10)
	want = []contract.Usage{{Ident: "cam-a", Day: "2026-12-10", Bytes: 160}}
	if got := m.Flush(); !reflect.DeepEqual(got, want) {
		t.Fatalf("after restart = %v, want %v", got, want)
	}

	// After midnight the new day starts from zero and yesterday, once sent, is dropped.
	c.t = c.t.Add(2 * time.Hour)
	m.Add("cam-a", 5)
	want = []contract.Usage{{Ident: "cam-a", Day: "2026-12-11", Bytes: 5}}
	if got := m.Flush(); !reflect.DeepEqual(got, want) {
		t.Fatalf("next day = %v, want %v", got, want)
	}
	restarted := Open(path, c.now)
	saved := 0
	for i := range restarted.shards {
		saved += len(restarted.shards[i].totals)
	}
	if saved != 1 {
		t.Fatalf("saved %d totals, want only today's", saved)
	}
}

func TestAConnectionCountsBothWaysOnceItIsNamed(t *testing.T) {
	m := Open("", nil)
	conns := m.Conns()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	wrapped := conns.Wrap(l)
	defer wrapped.Close()

	accepted := make(chan net.Conn, 2)
	go func() {
		for {
			c, err := wrapped.Accept()
			if err != nil {
				return
			}
			accepted <- c
		}
	}()

	camera, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer camera.Close()
	server := <-accepted

	// What arrives before the protocol names the camera is held, not lost.
	exchange(t, camera, server, 40, 0)
	conns.Name(camera.LocalAddr().String(), "cam-a")
	exchange(t, camera, server, 60, 25)

	// A caller nobody ever names is not anybody's traffic.
	stranger, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	other := <-accepted
	exchange(t, stranger, other, 500, 0)
	_ = stranger.Close()
	_ = other.Close()

	want := []contract.Usage{{Ident: "cam-a", Day: day(time.Now()), Bytes: 125}}
	if got := m.Flush(); !reflect.DeepEqual(got, want) {
		t.Fatalf("flush = %v, want %v", got, want)
	}
}

func exchange(t *testing.T, camera, server net.Conn, up, down int) {
	t.Helper()
	if _, err := camera.Write(make([]byte, up)); err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadFull(server, make([]byte, up)); err != nil {
		t.Fatal(err)
	}
	if down == 0 {
		return
	}
	if _, err := server.Write(make([]byte, down)); err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadFull(camera, make([]byte, down)); err != nil {
		t.Fatal(err)
	}
}

func TestANilMeterCountsNothing(t *testing.T) {
	var m *Meter
	m.Add("cam-a", 1)
	if got := m.Flush(); got != nil {
		t.Fatalf("nil meter flushed %v", got)
	}
	l := &net.TCPListener{}
	if m.Conns().Wrap(l) != net.Listener(l) {
		t.Fatal("a nil meter wrapped the listener")
	}
}
