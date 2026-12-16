// The camera-facing receiver: what reaches the shelf, what the platform is told, and what is turned away.
package upload

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
)

type sink struct{ got []contract.Media }

func (s *sink) Media(m contract.Media) { s.got = append(s.got, m) }

// alarmTime is 2026-03-01T10:00:00Z, the moment the camera says the file belongs to.
const alarmTime = 1772359200

func post(t *testing.T, h http.Handler, body, name string, file []byte) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	if body != "" {
		if err := w.WriteField("callbackBody", body); err != nil {
			t.Fatalf("field: %v", err)
		}
	}
	if name != "" {
		part, err := w.CreateFormFile("file", name)
		if err != nil {
			t.Fatalf("part: %v", err)
		}
		if _, err := part.Write(file); err != nil {
			t.Fatalf("write: %v", err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/jimi", &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func receiver(t *testing.T, allows func(string) bool) (http.Handler, *media.Dir, *sink) {
	t.Helper()
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	s := &sink{}
	return Handler(Options{
		Files: media.Keeper{Store: store, Sink: s}, Allows: allows,
		MaxBytes: 1 << 20,
		Now:      func() time.Time { return time.Unix(alarmTime, 0).UTC() },
	}), store, s
}

func TestAClipLandsOnTheShelfAndThePlatformHearsAboutIt(t *testing.T) {
	h, store, s := receiver(t, func(string) bool { return true })
	body := `{"imei":"358001","alarmTime":1772359200,"mimeType":"video/mp4","instructionId":"req-7"}`
	rec := post(t, h, body, "20260301100000_1.mp4", []byte("not really an mp4"))

	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var answered struct {
		Code int    `json:"code"`
		Data string `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &answered); err != nil {
		t.Fatalf("answer: %v", err)
	}
	if answered.Code != 0 {
		t.Fatalf("the camera was told the upload failed: %s", rec.Body.String())
	}

	if len(s.got) != 1 {
		t.Fatalf("media rows: %+v", s.got)
	}
	m := s.got[0]
	if m.Kind != "event_clip" {
		t.Fatalf("kind: %s", m.Kind)
	}
	if m.Ident != "358001" || m.FileName != "20260301100000_1.mp4" || m.RequestID != "req-7" {
		t.Fatalf("row: %+v", m)
	}
	// The camera's own alarm time, not the gateway's clock: it uploads after the fact,
	// and the key groups files by day.
	if !m.StartedAt.Equal(time.Unix(alarmTime, 0).UTC()) {
		t.Fatalf("startedAt: %s", m.StartedAt)
	}
	if m.SizeBytes != int64(len("not really an mp4")) || m.Status != "ready" {
		t.Fatalf("row: %+v", m)
	}
	if m.StorageKey != answered.Data {
		t.Fatalf("the camera was told a different key than the platform: %s %s", answered.Data, m.StorageKey)
	}
	on, err := os.ReadFile(filepath.Join(store.Root, filepath.FromSlash(m.StorageKey)))
	if err != nil {
		t.Fatalf("the row names a file that is not there: %v", err)
	}
	if string(on) != "not really an mp4" {
		t.Fatalf("bytes on the shelf: %q", on)
	}
}

func TestAPhotoIsASnapshot(t *testing.T) {
	h, _, s := receiver(t, nil)
	post(t, h, `{"imei":"358001","alarmTime":1772359200,"mimeType":"image/jpeg"}`, "a.jpg", []byte("x"))
	if len(s.got) != 1 || s.got[0].Kind != "snapshot" {
		t.Fatalf("%+v", s.got)
	}
}

// A camera that sends no type at all still has to be filed, and the extension is the only
// thing left to go on.
func TestWithoutAMimeTypeTheExtensionDecides(t *testing.T) {
	h, _, s := receiver(t, nil)
	post(t, h, `{"imei":"358001","alarmTime":1772359200}`, "b.mp4", []byte("x"))
	if len(s.got) != 1 || s.got[0].Kind != "event_clip" {
		t.Fatalf("%+v", s.got)
	}
}

func TestACameraNoListNamesIsTurnedAway(t *testing.T) {
	h, _, s := receiver(t, func(ident string) bool { return ident == "358001" })
	rec := post(t, h, `{"imei":"999","alarmTime":1772359200,"mimeType":"image/jpeg"}`, "a.jpg", []byte("x"))
	// Not found, not forbidden: a port with no credential should not confirm which
	// device numbers are real to whoever is scanning it.
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status %d", rec.Code)
	}
	if len(s.got) != 0 {
		t.Fatalf("it was stored anyway: %+v", s.got)
	}
}

// The name reaches a storage key, and a key reaches a directory.
func TestAFileNameThatIsAPathIsRefused(t *testing.T) {
	h, _, s := receiver(t, nil)
	for _, name := range []string{"../../etc/passwd", "a.php", "..", "no-extension", ""} {
		rec := post(t, h, `{"imei":"358001","alarmTime":1772359200,"mimeType":"image/jpeg"}`, name, []byte("x"))
		if rec.Code == http.StatusOK {
			t.Fatalf("%q was accepted", name)
		}
	}
	if len(s.got) != 0 {
		t.Fatalf("stored: %+v", s.got)
	}
}

// A name with a directory in it keeps its base, which is the one file it can mean. Both
// separators, because the camera's own filesystem is not this one's.
func TestOnlyTheBaseOfAPathIsKept(t *testing.T) {
	h, _, s := receiver(t, nil)
	for _, name := range []string{`DCIM\100\a.jpg`, "/absolute.jpg"} {
		rec := post(t, h, `{"imei":"358001","alarmTime":1772359200,"mimeType":"image/jpeg"}`,
			name, []byte("x"))
		if rec.Code != http.StatusOK {
			t.Fatalf("%q got %d: %s", name, rec.Code, rec.Body.String())
		}
	}
	if len(s.got) != 2 || s.got[0].FileName != "a.jpg" || s.got[1].FileName != "absolute.jpg" {
		t.Fatalf("%+v", s.got)
	}
}

func TestABodyThatNamesNoDeviceIsRefused(t *testing.T) {
	h, _, s := receiver(t, nil)
	for _, body := range []string{``, `{}`, `{"imei":""}`, `not json`} {
		rec := post(t, h, body, "a.jpg", []byte("x"))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%q got %d", body, rec.Code)
		}
	}
	if len(s.got) != 0 {
		t.Fatalf("stored: %+v", s.got)
	}
}

func TestAPostWithNoFileIsRefused(t *testing.T) {
	h, _, s := receiver(t, nil)
	rec := post(t, h, `{"imei":"358001","alarmTime":1772359200}`, "", nil)
	if rec.Code != http.StatusBadRequest || len(s.got) != 0 {
		t.Fatalf("status %d, stored %+v", rec.Code, s.got)
	}
}

// The redelivery a camera does when it did not hear an answer has to land on one row.
func TestTheSameFileTwiceCarriesTheSameKey(t *testing.T) {
	h, _, s := receiver(t, nil)
	body := `{"imei":"358001","alarmTime":1772359200,"mimeType":"image/jpeg"}`
	post(t, h, body, "a.jpg", []byte("x"))
	post(t, h, body, "a.jpg", []byte("x"))
	if len(s.got) != 2 || s.got[0].Key != s.got[1].Key {
		t.Fatalf("%+v", s.got)
	}
}

func TestABodyOverTheLimitIsRefusedRatherThanRead(t *testing.T) {
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	s := &sink{}
	h := Handler(Options{Files: media.Keeper{Store: store, Sink: s}, MaxBytes: 512, Now: time.Now})

	rec := post(t, h, `{"imei":"358001","alarmTime":1772359200,"mimeType":"video/mp4"}`,
		"a.mp4", bytes.Repeat([]byte("x"), 4096))
	if rec.Code != http.StatusRequestEntityTooLarge || len(s.got) != 0 {
		t.Fatalf("status %d, stored %+v", rec.Code, s.got)
	}
}

func TestWithNoStoreTheCameraIsToldToKeepTheFile(t *testing.T) {
	h := Handler(Options{Files: media.Keeper{Sink: &sink{}}, MaxBytes: 1 << 20})
	rec := post(t, h, `{"imei":"358001","alarmTime":1772359200}`, "a.jpg", []byte("x"))
	// Not a success: a camera told the upload was taken deletes its copy.
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status %d", rec.Code)
	}
}

// Only POST, and only the path a dialect is served on: a GET that answered would make the
// port a probe for whether a gateway is behind it.
func TestNothingElseIsServed(t *testing.T) {
	h, _, _ := receiver(t, nil)
	for _, r := range []*http.Request{
		httptest.NewRequest(http.MethodGet, "/jimi", nil),
		httptest.NewRequest(http.MethodPost, "/", nil),
		httptest.NewRequest(http.MethodPost, "/howen", nil),
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)
		if rec.Code == http.StatusOK {
			t.Fatalf("%s %s was served", r.Method, r.URL.Path)
		}
	}
}

// The imei becomes a directory in the store.
func TestAnImeiThatIsAPathIsRefusedBeforeAnythingIsStored(t *testing.T) {
	h, store, s := receiver(t, nil)
	for _, imei := range []string{"..", ".", "../../etc", "a/b", `a\b`, "a\x00b"} {
		raw, err := json.Marshal(map[string]any{"imei": imei, "alarmTime": alarmTime, "mimeType": "image/jpeg"})
		if err != nil {
			t.Fatal(err)
		}
		if rec := post(t, h, string(raw), "a.jpg", []byte("x")); rec.Code != http.StatusBadRequest {
			t.Errorf("imei %q got %d: %s", imei, rec.Code, rec.Body.String())
		}
	}
	if len(s.got) != 0 {
		t.Fatalf("stored: %+v", s.got)
	}
	if entries, _ := os.ReadDir(store.Root); len(entries) != 0 {
		t.Fatalf("the store was written to: %v", entries)
	}
}

// postFileFirst sends the file part before callbackBody, the order nothing rules out.
func postFileFirst(t *testing.T, h http.Handler, body, name string, file []byte) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	part, err := w.CreateFormFile("file", name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(file); err != nil {
		t.Fatal(err)
	}
	if err := w.WriteField("callbackBody", body); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/jimi", &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestAFileSentBeforeItsBodyIsStoredOnceTheBodyNamesTheDevice(t *testing.T) {
	h, _, s := receiver(t, func(id string) bool { return id == "358001" })
	rec := postFileFirst(t, h, `{"imei":"358001","alarmTime":1772359200,"mimeType":"video/mp4"}`, "a.mp4", []byte("clip"))
	if rec.Code != http.StatusOK || len(s.got) != 1 || s.got[0].SizeBytes != 4 {
		t.Fatalf("status %d, stored %+v", rec.Code, s.got)
	}
}

func TestAFileSentBeforeTheBodyOfAnUnknownDeviceIsNotKept(t *testing.T) {
	root := t.TempDir()
	store, err := media.NewDir(root)
	if err != nil {
		t.Fatal(err)
	}
	s := &sink{}
	h := Handler(Options{Files: media.Keeper{Store: store, Sink: s}, MaxBytes: 1 << 20, Allows: func(string) bool { return false }})
	rec := postFileFirst(t, h, `{"imei":"358001","alarmTime":1772359200}`, "a.mp4", []byte("clip"))
	if rec.Code != http.StatusNotFound || len(s.got) != 0 {
		t.Fatalf("status %d, stored %+v", rec.Code, s.got)
	}
	if entries, _ := os.ReadDir(root); len(entries) != 0 {
		t.Fatalf("the shelf holds a stranger's file: %v", entries)
	}
}

func TestAnUnknownDeviceWhoseBodyComesFirstIsRefusedBeforeItsFileIsRead(t *testing.T) {
	h, _, s := receiver(t, func(string) bool { return false })
	pr, pw := io.Pipe()
	w := multipart.NewWriter(pw)
	go func() {
		_ = w.WriteField("callbackBody", `{"imei":"358001"}`)
		part, _ := w.CreateFormFile("file", "a.mp4")
		// A body that never ends: the answer has to come without reading it.
		for {
			if _, err := part.Write(bytes.Repeat([]byte("x"), 1<<16)); err != nil {
				return
			}
		}
	}()
	t.Cleanup(func() { _ = pr.Close() })
	req := httptest.NewRequest(http.MethodPost, "/jimi", pr)
	req.Header.Set("Content-Type", w.FormDataContentType())
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound || len(s.got) != 0 {
		t.Fatalf("status %d, stored %+v", rec.Code, s.got)
	}
}

func TestSpoolsPastTheCapAreRefused(t *testing.T) {
	store, err := media.NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	o := Options{Files: media.Keeper{Store: store, Sink: &sink{}}, MaxBytes: 1 << 20, Spools: 1}
	h := Handler(o)
	// One upload holds the only spool: its file is in, its body never comes.
	pr, pw := io.Pipe()
	w := multipart.NewWriter(pw)
	held := make(chan struct{})
	go func() {
		part, _ := w.CreateFormFile("file", "a.mp4")
		_, _ = part.Write([]byte("clip"))
		_, _ = w.CreatePart(map[string][]string{"Content-Disposition": {`form-data; name="other"`}})
		close(held)
	}()
	req := httptest.NewRequest(http.MethodPost, "/jimi", pr)
	req.Header.Set("Content-Type", w.FormDataContentType())
	done := make(chan struct{})
	go func() { h.ServeHTTP(httptest.NewRecorder(), req); close(done) }()
	<-held
	time.Sleep(50 * time.Millisecond)

	rec := postFileFirst(t, h, `{"imei":"358001"}`, "b.mp4", []byte("clip"))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status %d with the only spool taken", rec.Code)
	}
	_ = pw.Close()
	<-done
	if rec := postFileFirst(t, h, `{"imei":"358001"}`, "c.mp4", []byte("clip")); rec.Code != http.StatusOK {
		t.Fatalf("status %d once the spool was free again", rec.Code)
	}
}
