package attach

import (
	"bytes"
	"encoding/hex"
	"errors"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"io"
	"net"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

// capture is one whole upload from device 1001: file list, file header, three packets out
// of order, completion.
var capture = []string{
	"7e1210005a00000000100100013132333463642e3132333463642e250219204100010100323032342d31312d32325f31" +
		"305f30305f30305f00000000000000000000000000011c323032342d31312d32325f31305f30305f30305f646174612e" +
		"7478740000000c407e",
	"7e1211002200000000100100021c323032342d31312d32325f31305f30305f30305f646174612e747874040000000c65" +
		"7e",
	"30316364323032342d31312d32325f31305f30305f30305f646174612e74787400000000000000000000000000000000" +
		"00000000000000000004000000046f776f72",
	"30316364323032342d31312d32325f31305f30305f30305f646174612e74787400000000000000000000000000000000" +
		"000000000000000000080000000464313233",
	"30316364323032342d31312d32325f31305f30305f30305f646174612e74787400000000000000000000000000000000" +
		"000000000000000000000000000468656c6c",
	"7e1212002200000000100100041c323032342d31312d32325f31305f30305f30305f646174612e747874040000000c60" +
		"7e",
}

type putLog struct {
	mu    sync.Mutex
	keys  []string
	sizes []int64
	// failFirst makes the first write fail, the way a full disk does for one write.
	failFirst bool
}

func (p *putLog) Put(key string, data []byte) error {
	_, err := p.PutStream(key, bytes.NewReader(data))
	return err
}

func (p *putLog) PutStream(key string, r io.Reader) (int64, error) {
	n, _ := io.Copy(io.Discard, r)
	p.mu.Lock()
	defer p.mu.Unlock()
	p.keys = append(p.keys, key)
	p.sizes = append(p.sizes, n)
	if p.failFirst && len(p.keys) == 1 {
		return 0, errors.New("disk full")
	}
	return n, nil
}

func (p *putLog) count() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.keys)
}

// upload sends the capture to a running Server and hangs up, so OnDone has run when the
// connection's last byte is gone.
func upload(t *testing.T, o Options) *putLog {
	t.Helper()
	return uploadFrames(t, o, capture)
}

func uploadFrames(t *testing.T, o Options, frames []string) *putLog {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := l.Addr().String()
	_ = l.Close()
	o.Addr = addr
	o.Loc = time.UTC
	o.Files.Sink = sink.New(sink.Options{URL: "http://127.0.0.1:1/unused"})
	store, _ := o.Files.Store.(*putLog)
	srv := New(o)
	go func() { _ = srv.Run() }()
	t.Cleanup(func() { _ = srv.Close() })

	var conn net.Conn
	for i := 0; i < 100; i++ {
		if conn, err = net.Dial("tcp", addr); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	for _, frame := range frames {
		raw, _ := hex.DecodeString(frame)
		if _, err := conn.Write(raw); err != nil {
			t.Fatal(err)
		}
		time.Sleep(10 * time.Millisecond)
	}
	_ = conn.Close()
	time.Sleep(200 * time.Millisecond)
	return store
}

func TestAnUploadFromADeviceNotAllowedIsNotStored(t *testing.T) {
	store := upload(t, Options{Files: media.Keeper{Store: &putLog{}}, Allows: func(ident string) bool { return ident != "1001" }})
	if n := store.count(); n != 0 {
		t.Fatalf("a refused device's file was stored: %v", store.keys)
	}
}

func TestAnUploadFromAnAllowedDeviceIsStored(t *testing.T) {
	store := upload(t, Options{Files: media.Keeper{Store: &putLog{}}, Allows: func(ident string) bool { return ident == "1001" }})
	if n := store.count(); n != 1 {
		t.Fatalf("want the file stored once, got %v", store.keys)
	}
}

func TestAFileThatCouldNotBeStoredIsTriedAgainWhenTheUploadEnds(t *testing.T) {
	store := upload(t, Options{Files: media.Keeper{Store: &putLog{failFirst: true}}})
	if n := store.count(); n != 2 {
		t.Fatalf("a failed Put must not mark the file done: %d attempts, %v", n, store.keys)
	}
}

func declaredOnlyFrame(t *testing.T, size uint32) string {
	t.Helper()
	raw, err := hex.DecodeString(capture[1])
	if err != nil {
		t.Fatal(err)
	}
	raw[len(raw)-6] = byte(size >> 24)
	raw[len(raw)-5] = byte(size >> 16)
	raw[len(raw)-4] = byte(size >> 8)
	raw[len(raw)-3] = byte(size)
	var sum byte
	for _, b := range raw[1 : len(raw)-2] {
		sum ^= b
	}
	raw[len(raw)-2] = sum
	return hex.EncodeToString(raw)
}

func TestADeclaredFileWithNoBytesIsNotStored(t *testing.T) {
	store := uploadFrames(t, Options{Files: media.Keeper{Store: &putLog{}}},
		[]string{capture[0], declaredOnlyFrame(t, 1<<20)})
	if n := store.count(); n != 0 {
		t.Fatalf("a file with no bytes was stored: %v", store.keys)
	}
}
