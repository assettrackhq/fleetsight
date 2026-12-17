// Proves the S3 writer against golden signatures and a fake bucket: one PUT, many parts, retries.
// A wrong signature is a 403 for every clip we ever store, so it is checked against another implementation.
package media

import (
	"bytes"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

// The goldens come from botocore's S3SigV4Auth signing the same three requests — another
// implementation, not ours. Regenerate with:
//
//	pip install botocore
//	python3 - <<'PY'
//	import datetime, botocore.auth as a
//	from botocore.awsrequest import AWSRequest
//	from botocore.credentials import Credentials
//	a.get_current_datetime = lambda: datetime.datetime(2026, 9, 20, 8, 0, 0)
//	r = AWSRequest(method='PUT', url=URL, data=BODY, headers=HEADERS)
//	a.S3SigV4Auth(Credentials(KEY, SECRET), 's3', 'eu-central-1').add_auth(r)
//	print(r.headers['Authorization'])
//	PY
const (
	goldenKey    = "AKIAIOSFODNN7EXAMPLE"
	goldenSecret = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
	goldenHost   = "https://fsn1.your-objectstorage.com"
)

var goldenAt = time.Date(2026, 9, 20, 8, 0, 0, 0, time.UTC)

func TestSignatureMatchesAnotherImplementation(t *testing.T) {
	cases := []struct {
		name, method, url, body, contentType, want string
	}{
		{
			name: "put object, and a space in the key", method: http.MethodPut,
			url:  goldenHost + "/fleetsight-clips/00000001/2026-09-20/win%20one.mp4",
			body: "clip bytes", contentType: "video/mp4",
			want: "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20260920/eu-central-1/s3/aws4_request, " +
				"SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, " +
				"Signature=1aa69aaf933be236ef552e95956b2460a659b1ea34aeec65780b7123abdee5fd",
		},
		{
			name: "upload part, two query parameters and an escaped upload id", method: http.MethodPut,
			url:  goldenHost + "/fleetsight-clips/00000001/2026-09-20/win.mp4?partNumber=2&uploadId=abc%2Fdef",
			body: "part bytes",
			want: "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20260920/eu-central-1/s3/aws4_request, " +
				"SignedHeaders=host;x-amz-content-sha256;x-amz-date, " +
				"Signature=46ca6f6a215d0e893ff158aa760712ea9c94de731e11742e6edf2842ea423cda",
		},
		{
			name: "create multipart, a query parameter with no value and no body", method: http.MethodPost,
			url:         goldenHost + "/fleetsight-clips/00000001/2026-09-20/win.mp4?uploads=",
			contentType: "video/mp4",
			want: "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20260920/eu-central-1/s3/aws4_request, " +
				"SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, " +
				"Signature=d506f1edce70cd196219ec4a065057da16a83667402316e6d9c0361c3dbd03e7",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			req, err := http.NewRequest(c.method, c.url, strings.NewReader(c.body))
			if err != nil {
				t.Fatal(err)
			}
			if c.contentType != "" {
				req.Header.Set("Content-Type", c.contentType)
			}
			sign(req, "eu-central-1", goldenKey, goldenSecret, sha256Hex([]byte(c.body)), goldenAt)
			if got := req.Header.Get("Authorization"); got != c.want {
				t.Errorf("signature differs\n got %s\nwant %s", got, c.want)
			}
			if got := req.Header.Get("x-amz-date"); got != "20260920T080000Z" {
				t.Errorf("x-amz-date = %s", got)
			}
		})
	}
}

// bucket is the smallest thing that behaves like S3: it keeps parts, joins them on
// complete, and can be told to fail a given request the way real storage does.
type bucket struct {
	mu      sync.Mutex
	objects map[string][]byte
	parts   map[int][]byte
	calls   []string
	fail    func(call string, n int) (int, string)
	seen    map[string]int
	queries []string
}

func newBucket() *bucket {
	return &bucket{objects: map[string][]byte{}, parts: map[int][]byte{}, seen: map[string]int{}}
}

func (b *bucket) serve(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	q := r.URL.Query()
	call := r.Method
	switch {
	case q.Has("uploads"):
		call = "create"
	case q.Has("partNumber"):
		call = "part"
	case q.Has("uploadId") && r.Method == http.MethodPost:
		call = "complete"
	case q.Has("uploadId") && r.Method == http.MethodDelete:
		call = "abort"
	case r.Method == http.MethodPut:
		call = "put"
	}

	b.mu.Lock()
	b.calls = append(b.calls, call)
	b.queries = append(b.queries, r.URL.RawQuery)
	b.seen[call]++
	n := b.seen[call]
	fail := b.fail
	b.mu.Unlock()

	if r.Header.Get("Authorization") == "" {
		http.Error(w, "<Error><Code>AccessDenied</Code><Message>unsigned</Message></Error>", http.StatusForbidden)
		return
	}
	if fail != nil {
		if code, answer := fail(call, n); code != 0 {
			w.WriteHeader(code)
			_, _ = io.WriteString(w, answer)
			return
		}
	}

	b.mu.Lock()
	defer b.mu.Unlock()
	switch call {
	case "create":
		_, _ = io.WriteString(w, `<InitiateMultipartUploadResult><UploadId>up/1</UploadId></InitiateMultipartUploadResult>`)
	case "part":
		number := 0
		fmt.Sscanf(q.Get("partNumber"), "%d", &number)
		b.parts[number] = body
		w.Header().Set("ETag", fmt.Sprintf("%q", fmt.Sprintf("etag-%d", number)))
	case "complete":
		joined := []byte{}
		for i := 1; i <= len(b.parts); i++ {
			joined = append(joined, b.parts[i]...)
		}
		b.objects[r.URL.Path] = joined
		_, _ = io.WriteString(w, `<CompleteMultipartUploadResult><ETag>"done"</ETag></CompleteMultipartUploadResult>`)
	case "abort":
		w.WriteHeader(http.StatusNoContent)
	case "put":
		b.objects[r.URL.Path] = body
		w.Header().Set("ETag", `"one"`)
	}
}

func testStore(t *testing.T, b *bucket, partSize int64) *S3 {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(b.serve))
	t.Cleanup(server.Close)
	s, err := NewS3(S3{
		Endpoint: server.URL, Bucket: "clips", Region: "eu-central-1",
		Key: goldenKey, Secret: goldenSecret, PartSize: partSize,
		Backoff: time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestSmallFileGoesUpAsOneRequest(t *testing.T) {
	b := newBucket()
	s := testStore(t, b, minPartSize)

	data := bytes.Repeat([]byte("x"), 1024)
	n, err := s.PutStream("00000001/2026-09-20/win.mp4", bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if n != int64(len(data)) {
		t.Errorf("wrote %d bytes, had %d", n, len(data))
	}
	if got := strings.Join(b.calls, ","); got != "put" {
		t.Errorf("a kilobyte took %q, not one PUT", got)
	}
	if !bytes.Equal(b.objects["/clips/00000001/2026-09-20/win.mp4"], data) {
		t.Error("what landed in the bucket is not what was sent")
	}
}

func TestACardWindowGoesUpInParts(t *testing.T) {
	b := newBucket()
	s := testStore(t, b, minPartSize)

	// Two and a bit parts: the last one short, which is the case S3 treats differently.
	data := make([]byte, minPartSize*2+4096)
	if _, err := rand.Read(data); err != nil {
		t.Fatal(err)
	}
	n, err := s.PutStream("00000001/2026-09-20/pull.mp4", bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if n != int64(len(data)) {
		t.Errorf("wrote %d bytes, had %d", n, len(data))
	}
	if got := strings.Join(b.calls, ","); got != "create,part,part,part,complete" {
		t.Errorf("calls were %q", got)
	}
	if !bytes.Equal(b.objects["/clips/00000001/2026-09-20/pull.mp4"], data) {
		t.Error("the parts did not join back into the file that was sent")
	}
}

func TestStorageUnderLoadIsTriedAgain(t *testing.T) {
	b := newBucket()
	b.fail = func(call string, n int) (int, string) {
		if call == "put" && n == 1 {
			return http.StatusServiceUnavailable, "<Error><Code>SlowDown</Code><Message>busy</Message></Error>"
		}
		return 0, ""
	}
	s := testStore(t, b, minPartSize)

	if err := s.Put("00000001/2026-09-20/frame.jpg", []byte("jpeg")); err != nil {
		t.Fatalf("a 503 should be tried again: %v", err)
	}
	if got := strings.Join(b.calls, ","); got != "put,put" {
		t.Errorf("calls were %q", got)
	}
}

func TestARefusedSignatureIsNotTriedAgain(t *testing.T) {
	b := newBucket()
	b.fail = func(call string, n int) (int, string) {
		return http.StatusForbidden, "<Error><Code>SignatureDoesNotMatch</Code><Message>no</Message></Error>"
	}
	s := testStore(t, b, minPartSize)

	err := s.Put("00000001/2026-09-20/frame.jpg", []byte("jpeg"))
	if err == nil || !strings.Contains(err.Error(), "SignatureDoesNotMatch") {
		t.Fatalf("want the reason in the error, got %v", err)
	}
	if got := strings.Join(b.calls, ","); got != "put" {
		t.Errorf("403 was retried: %q", got)
	}
}

func TestAFailedPartAbortsTheUpload(t *testing.T) {
	b := newBucket()
	b.fail = func(call string, n int) (int, string) {
		if call == "part" && n == 2 {
			return http.StatusForbidden, "<Error><Code>AccessDenied</Code><Message>no</Message></Error>"
		}
		return 0, ""
	}
	s := testStore(t, b, minPartSize)

	if _, err := s.PutStream("k/pull.mp4", bytes.NewReader(make([]byte, minPartSize*2))); err == nil {
		t.Fatal("want the error through")
	}
	if !strings.Contains(strings.Join(b.calls, ","), "abort") {
		t.Errorf("parts were left to be paid for: %q", strings.Join(b.calls, ","))
	}
}

// The one S3 answer that lies with its status line.
func TestAnErrorDocumentUnderTwoHundredIsAFailure(t *testing.T) {
	b := newBucket()
	b.fail = func(call string, n int) (int, string) {
		if call == "complete" {
			return http.StatusOK, "<Error><Code>InternalError</Code><Message>joining failed</Message></Error>"
		}
		return 0, ""
	}
	s := testStore(t, b, minPartSize)

	_, err := s.PutStream("k/pull.mp4", bytes.NewReader(make([]byte, minPartSize+1)))
	if err == nil || !strings.Contains(err.Error(), "joining failed") {
		t.Fatalf("a 200 with an error document has to fail, got %v", err)
	}
}

// A slash in an upload id is data, not a path separator: signed and sent as %2F, or the
// storage computes another signature than the one the request carries.
func TestUploadIDIsEscapedAsAQueryValue(t *testing.T) {
	b := newBucket()
	s := testStore(t, b, minPartSize)

	data := make([]byte, minPartSize+1)
	if _, err := s.PutStream("00000001/2026-09-20/pull.mp4", bytes.NewReader(data)); err != nil {
		t.Fatal(err)
	}
	var withID int
	for i, call := range b.calls {
		if call == "create" {
			continue
		}
		withID++
		if !strings.Contains(b.queries[i], "uploadId=up%2F1") {
			t.Errorf("%s was sent with query %q, want uploadId=up%%2F1", call, b.queries[i])
		}
	}
	if withID == 0 {
		t.Fatal("no request carried the upload id")
	}
}

func TestEscapeQueryEscapesWhatEscapeKeyKeeps(t *testing.T) {
	if got := escapeKey("a/b c"); got != "a/b%20c" {
		t.Errorf("escapeKey = %q", got)
	}
	if got := escapeQuery("a/b c~"); got != "a%2Fb%20c~" {
		t.Errorf("escapeQuery = %q", got)
	}
}

func TestSmallFileDoesNotAllocateAPart(t *testing.T) {
	b := newBucket()
	s := testStore(t, b, minPartSize)
	data := bytes.Repeat([]byte("x"), 1024)

	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	if _, err := s.PutStream("00000001/2026-09-20/win.mp4", bytes.NewReader(data)); err != nil {
		t.Fatal(err)
	}
	runtime.ReadMemStats(&after)
	if grew := after.TotalAlloc - before.TotalAlloc; grew > minPartSize/2 {
		t.Errorf("a kilobyte allocated %d bytes", grew)
	}
}

func TestDefaultClientHasAHeaderTimeoutAndNoOverallOne(t *testing.T) {
	s, err := NewS3(S3{Endpoint: "https://storage.example", Bucket: "b", Key: "k", Secret: "s"})
	if err != nil {
		t.Fatal(err)
	}
	if s.HTTP.Timeout != 0 {
		t.Errorf("overall timeout is %s, which cuts a slow upload in half", s.HTTP.Timeout)
	}
	tr, ok := s.HTTP.Transport.(*http.Transport)
	if !ok || tr.ResponseHeaderTimeout != responseHeaderTimeout {
		t.Errorf("transport = %#v, want a response header timeout of %s", s.HTTP.Transport, responseHeaderTimeout)
	}
}

func TestQueryIsSortedByName(t *testing.T) {
	if got := canonicalQuery("a=1&a-b=2&uploads"); got != "a=1&a-b=2&uploads=" {
		t.Fatalf("got %q", got)
	}
}

type truncatedReader struct {
	data []byte
	err  error
}

func (r *truncatedReader) Read(p []byte) (int, error) {
	if len(r.data) == 0 {
		return 0, r.err
	}
	n := copy(p, r.data)
	r.data = r.data[n:]
	return n, nil
}

func TestATruncatedUploadIsNotCompleted(t *testing.T) {
	for _, extra := range []int{0, 100} {
		t.Run(fmt.Sprintf("extra-%d", extra), func(t *testing.T) {
			b := newBucket()
			s := testStore(t, b, minPartSize)
			data := make([]byte, minPartSize+extra)
			for i := range data {
				data[i] = byte(i % 251)
			}
			_, err := s.PutStream("00000001/2026-09-20/pull.mp4",
				&truncatedReader{data: data, err: io.ErrUnexpectedEOF})
			if !errors.Is(err, io.ErrUnexpectedEOF) {
				t.Fatalf("err = %v, want the read error", err)
			}
			if _, ok := b.objects["/clips/00000001/2026-09-20/pull.mp4"]; ok {
				t.Fatal("a truncated upload was completed")
			}
			if !strings.Contains(strings.Join(b.calls, ","), "abort") {
				t.Errorf("nothing aborted the truncated upload: %q", b.calls)
			}
		})
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type brokenBody struct{}

func (brokenBody) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }
func (brokenBody) Close() error             { return nil }

func TestAResponseBodyThatBreaksIsNotSuccess(t *testing.T) {
	calls := 0
	s, err := NewS3(S3{
		Endpoint: "https://storage.example", Bucket: "b", Key: "k", Secret: "s",
		Backoff: time.Millisecond,
		HTTP: &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			calls++
			return &http.Response{
				Status: "200 OK", StatusCode: http.StatusOK,
				Header: http.Header{}, Body: brokenBody{}, Request: req,
			}, nil
		})},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Put("cam/a.mp4", []byte("bytes")); !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("err = %v, want the body read error", err)
	}
	if calls != maxAttempts {
		t.Fatalf("calls = %d, want %d", calls, maxAttempts)
	}
}
