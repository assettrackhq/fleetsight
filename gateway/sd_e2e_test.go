// A window pulled off the card, end to end: the order, the FTP upload, the clip, the result.
// The camera here does what a camera does — it takes the 0x9206 and dials the address in it.
package gateway_test

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/assettrackhq/jt808"
	"github.com/assettrackhq/jt808/terminal"

	"github.com/assettrackhq/fleetsight/gateway/internal/api"
	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/ftp"
	"github.com/assettrackhq/fleetsight/gateway/internal/ingest"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"github.com/assettrackhq/fleetsight/gateway/internal/pull"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
)

const requestID = "sdr_e2e_1"

// clip is what the camera "cuts off its card" — bytes with a shape, so a truncated upload
// would be visible rather than merely shorter.
var clip = bytes.Repeat([]byte("FLEETSIGHTMP4"), 4096)

func TestAWindowPulledOffTheCardBecomesAClip(t *testing.T) {
	platform := newPlatform(t)
	defer platform.Close()

	out := sink.New(sink.Options{URL: platform.URL, BatchMax: 1, Interval: 20 * time.Millisecond})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go out.Run(ctx)

	root := t.TempDir()
	store, err := media.NewDir(root)
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	pulls := pull.New(time.Now)

	// The gateway's own FTP receiver, which is the point: the bytes land on our shelf and
	// not on a third party's.
	ftpAddr := freeAddr(t)
	host, portText, _ := net.SplitHostPort(ftpAddr)
	ftpPort, _ := strconv.Atoi(portText)
	cards := ftp.New(ftp.Options{
		Addr: ftpAddr, User: "fleetsight", Pass: "secret", PublicIP: host,
		Started: ftp.Collector{Files: media.Keeper{Store: store, Sink: out}, Pulls: pulls}.Started,
		Stored:  ftp.Collector{Files: media.Keeper{Store: store, Sink: out}, Pulls: pulls}.Stored,
		Store:   ftp.Collector{Files: media.Keeper{Store: store, Sink: out}, Pulls: pulls}.Put,
	})
	go func() { _ = cards.ListenAndServe() }()
	defer cards.Close()
	waitFor(t, ftpAddr)

	jtAddr := freeAddr(t)
	cameras := ingest.New(ingest.Options{
		Addr:    jtAddr,
		Decoder: &decode.Decoder{Loc: time.UTC, Now: time.Now},
		Sink:    out, Files: media.Keeper{Store: store, Sink: out}, Pulls: pulls,
	})
	go func() { _ = cameras.Run() }()
	defer cameras.Close()
	waitFor(t, jtAddr)

	control := httptest.NewServer(api.Handler(api.Options{
		Token: "test-token", Server: cameras, Sink: out, Pulls: pulls,
		FTPHost: host, FTPPort: ftpPort, FTPUser: "fleetsight", FTPPass: "secret",
		Loc: time.UTC,
	}))
	defer control.Close()

	dev, err := terminal.Dial(jtAddr, ident, jt808.V2019)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer dev.Close()

	cam := &uploader{t: t}
	go func() { _ = dev.Serve(cam.handle) }()
	if err := dev.Heartbeat(); err != nil {
		t.Fatalf("heartbeat: %v", err)
	}
	waitForTrue(t, func() bool { return len(cameras.Sessions().Devices()) == 1 })

	body := fmt.Sprintf(`{"requestId":%q,"channel":2,"from":"2026-09-20T08:00:00Z","to":"2026-09-20T08:00:20Z","stream":"sub","when":"now"}`, requestID)
	req, err := http.NewRequest(http.MethodPost, control.URL+"/v1/devices/"+ident+"/sd/upload", strings.NewReader(body))
	if err != nil {
		t.Fatalf("order: %v", err)
	}
	req.Header.Set("Authorization", "Bearer test-token")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("order: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("the order was refused with %d", resp.StatusCode)
	}

	// What the camera was told: our own receiver, the request as the directory, the sub
	// stream, video only. Each of these is a line on somebody's mobile data bill.
	order := cam.await(t)
	if order.Host != host || int(order.Port) != ftpPort {
		t.Fatalf("the camera was sent to %s:%d", order.Host, order.Port)
	}
	if order.Path != "/"+requestID {
		t.Fatalf("the camera was told to upload into %q", order.Path)
	}
	if order.Stream != jt808.CardStreamSub {
		t.Fatalf("stream byte is %d, sub is %d", order.Stream, jt808.CardStreamSub)
	}
	if order.Media != jt808.CardVideoOnly {
		t.Fatalf("media byte is %d: audio nobody asked for costs data and needs a legal basis", order.Media)
	}
	if order.When&jt808.UploadOverCellular == 0 {
		t.Fatalf("when byte is %d: a camera on the road has only the mobile network", order.When)
	}

	// The file arrives, and the platform hears about it twice: once when it starts and
	// once when it is whole.
	starting := platform.await(t, func(b contract.Batch) bool {
		return len(b.Media) > 0 && b.Media[0].Status == "uploading"
	})
	if starting.Media[0].RequestID != requestID {
		t.Fatalf("a clip with no request cannot be filed: %+v", starting.Media[0])
	}

	done := platform.await(t, func(b contract.Batch) bool {
		return len(b.Media) > 0 && b.Media[0].Status == "ready"
	})
	m := done.Media[0]
	if m.SizeBytes != int64(len(clip)) {
		t.Fatalf("stored %d bytes of %d", m.SizeBytes, len(clip))
	}
	if m.Kind != "sd_export" || m.RequestID != requestID {
		t.Fatalf("clip: %+v", m)
	}
	if m.Channel == nil || *m.Channel != 2 {
		t.Fatalf("the clip lost the channel it was asked for: %+v", m.Channel)
	}
	if m.StartedAt.UTC().Format(time.RFC3339) != "2026-09-20T08:00:00Z" {
		t.Fatalf("a clip belongs where it was recorded, not where it arrived: %v", m.StartedAt)
	}

	// And the bytes are on the shelf, whole.
	onDisk, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(m.StorageKey)))
	if err != nil {
		t.Fatalf("reading what was stored: %v", err)
	}
	if !bytes.Equal(onDisk, clip) {
		t.Fatalf("stored %d bytes, the camera sent %d", len(onDisk), len(clip))
	}

	// Finally the camera's own verdict, which is what fails a request that produced no file.
	result := platform.await(t, func(b contract.Batch) bool { return len(b.Uploads) > 0 })
	if u := result.Uploads[0]; u.RequestID != requestID || u.Result != 0 || u.Ident != ident {
		t.Fatalf("upload result: %+v", u)
	}
}

// uploader is a camera that takes a 0x9206 and does what it says: dials the FTP server it
// was given, sends the file, then reports the outcome with a 0x1206. It is on the mobile
// network, and like the cameras in the field it acknowledges an order that does not allow
// that network and then sends nothing.
type uploader struct {
	t *testing.T

	mu    sync.Mutex
	order *jt808.FTPUpload
}

func (c *uploader) handle(dev *terminal.Client, m *jt808.Message) bool {
	if m.Header.ID != jt808.MsgFTPUpload {
		return false
	}
	var order jt808.FTPUpload
	if err := order.Decode(m.Body); err != nil {
		c.t.Errorf("the camera could not read the order: %v", err)
		return false
	}
	c.mu.Lock()
	c.order = &order
	c.mu.Unlock()

	if order.When&jt808.UploadOverCellular == 0 {
		return false
	}
	// Uploading happens after the acknowledgement, exactly as it does on a real camera:
	// the transfer takes minutes and nothing is waiting on this goroutine.
	go func() {
		if err := upload(order, clip); err != nil {
			c.t.Errorf("upload: %v", err)
			return
		}
		done := jt808.FTPUploadDone{Serial: m.Header.Serial, Result: 0}
		if _, err := dev.Send(jt808.MsgFTPUploadDone, done.AppendBody(nil)); err != nil {
			c.t.Errorf("reporting the upload: %v", err)
		}
	}()
	return false
}

func (c *uploader) await(t *testing.T) jt808.FTPUpload {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		c.mu.Lock()
		order := c.order
		c.mu.Unlock()
		if order != nil {
			return *order
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("the camera was never told to upload anything")
	return jt808.FTPUpload{}
}

// upload is the camera's FTP client: log in, change into the directory it was given, and
// send the file through a passive data connection.
func upload(order jt808.FTPUpload, data []byte) error {
	conn, err := net.Dial("tcp", net.JoinHostPort(order.Host, strconv.Itoa(int(order.Port))))
	if err != nil {
		return err
	}
	defer conn.Close()
	r := bufio.NewReader(conn)

	line := func() (string, error) {
		for {
			s, err := r.ReadString('\n')
			if err != nil {
				return "", err
			}
			s = strings.TrimRight(s, "\r\n")
			if len(s) > 3 && s[3] == '-' || strings.HasPrefix(s, " ") {
				continue
			}
			return s, nil
		}
	}
	say := func(format string, args ...any) (string, error) {
		if _, err := fmt.Fprintf(conn, format+"\r\n", args...); err != nil {
			return "", err
		}
		return line()
	}

	if _, err := line(); err != nil {
		return err
	}
	if _, err := say("USER %s", order.User); err != nil {
		return err
	}
	if answer, err := say("PASS %s", order.Password); err != nil || !strings.HasPrefix(answer, "230") {
		return fmt.Errorf("login: %v %q", err, answer)
	}
	if _, err := say("TYPE I"); err != nil {
		return err
	}
	if _, err := say("MKD %s", order.Path); err != nil {
		return err
	}
	if answer, err := say("CWD %s", order.Path); err != nil || !strings.HasPrefix(answer, "250") {
		return fmt.Errorf("cwd: %v %q", err, answer)
	}

	answer, err := say("PASV")
	if err != nil {
		return err
	}
	open, closing := strings.Index(answer, "("), strings.Index(answer, ")")
	if open < 0 || closing < 0 {
		return fmt.Errorf("no address in %q", answer)
	}
	parts := strings.Split(answer[open+1:closing], ",")
	if len(parts) != 6 {
		return fmt.Errorf("odd address %q", answer)
	}
	nums := make([]int, 6)
	for i, p := range parts {
		if nums[i], err = strconv.Atoi(strings.TrimSpace(p)); err != nil {
			return err
		}
	}
	dataConn, err := net.Dial("tcp", fmt.Sprintf("%d.%d.%d.%d:%d", nums[0], nums[1], nums[2], nums[3], nums[4]<<8|nums[5]))
	if err != nil {
		return err
	}
	if answer, err = say("STOR %s_2_1_0_win.mp4", ident); err != nil || !strings.HasPrefix(answer, "150") {
		_ = dataConn.Close()
		return fmt.Errorf("stor: %v %q", err, answer)
	}
	if _, err := dataConn.Write(data); err != nil {
		_ = dataConn.Close()
		return err
	}
	_ = dataConn.Close()
	if answer, err = line(); err != nil || !strings.HasPrefix(answer, "226") {
		return fmt.Errorf("after the file: %v %q", err, answer)
	}
	_, _ = say("QUIT")
	return nil
}

func waitForTrue(t *testing.T, ok func() bool) {
	t.Helper()
	for range 100 {
		if ok() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("the condition never became true")
}
