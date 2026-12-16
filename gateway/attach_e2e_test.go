// The attachment path, replayed from real T/JSATL12 frames a device once sent.
// Frames come from go-jt808's own capture, so this checks us against a camera, not against our idea of one.
package gateway_test

import (
	"encoding/hex"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/attach"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"

	"context"
)

// A capture of one upload: the alarm's file list, the file header, three data packets
// out of order, and the completion message.
var session = []string{
	"7e1210005a00000000100100013132333463642e3132333463642e250219204100010100323032342d31312d32325f31305f30305f30305f00000000000000000000000000011c323032342d31312d32325f31305f30305f30305f646174612e7478740000000c407e",
	"7e1211002200000000100100021c323032342d31312d32325f31305f30305f30305f646174612e747874040000000c657e",
	"30316364323032342d31312d32325f31305f30305f30305f646174612e747874000000000000000000000000000000000000000000000000000400000004" + "6f776f72",
	"30316364323032342d31312d32325f31305f30305f30305f646174612e747874000000000000000000000000000000000000000000000000000800000004" + "64313233",
	"30316364323032342d31312d32325f31305f30305f30305f646174612e747874000000000000000000000000000000000000000000000000000000000004" + "68656c6c",
	"7e1212002200000000100100041c323032342d31312d32325f31305f30305f30305f646174612e747874040000000c607e",
}

func TestAnAlarmsFilesAreStoredAndAnnounced(t *testing.T) {
	platform := newPlatform(t)
	defer platform.Close()

	out := sink.New(sink.Options{URL: platform.URL, Interval: 50 * time.Millisecond})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go out.Run(ctx)

	root := t.TempDir()
	store, err := media.NewDir(root)
	if err != nil {
		t.Fatalf("store: %v", err)
	}

	addr := freeAddr(t)
	files := attach.New(attach.Options{
		Addr: addr, Files: media.Keeper{Store: store, Sink: out}, Loc: time.FixedZone("GMT+8", 8*3600),
	})
	go func() { _ = files.Run() }()
	defer files.Close()
	waitFor(t, addr)

	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	for _, frame := range session {
		raw, err := hex.DecodeString(strings.ReplaceAll(frame, "\n", ""))
		if err != nil {
			t.Fatalf("frame: %v", err)
		}
		if _, err := conn.Write(raw); err != nil {
			t.Fatalf("write: %v", err)
		}
		time.Sleep(30 * time.Millisecond)
	}
	// A camera hangs up when it is done, and the gateway must not need that to publish.
	_ = conn.Close()

	batch := platform.await(t, func(b contract.Batch) bool { return len(b.Media) > 0 })
	m := batch.Media[0]
	if m.FileName != "2024-11-22_10_00_00_data.txt" {
		t.Fatalf("file name: %q", m.FileName)
	}
	if m.SizeBytes != 12 || m.Status != "ready" {
		t.Fatalf("the camera promised 12 bytes: %+v", m)
	}
	if m.AlarmNo == "" {
		t.Fatal("the clip arrived without the alarm it belongs to")
	}
	// The name is not the standard's, so there is no channel to be had — and none invented.
	if m.Channel != nil {
		t.Fatalf("channel guessed out of a non-standard name: %d", *m.Channel)
	}

	onDisk, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(m.StorageKey)))
	if err != nil {
		t.Fatalf("stored file: %v", err)
	}
	// The packets arrived at offsets 4, 8 and 0: the file is only right if they were
	// written where they belong, not in the order they came.
	if string(onDisk) != "helloword123" {
		t.Fatalf("assembled file is %q", onDisk)
	}
}
