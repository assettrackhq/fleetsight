// The other Store: clips go to S3-compatible object storage instead of the gateway's disk.
// Hand-rolled like the protocol — an SDK to sign three requests is sixty packages of nothing.
package media

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// DefaultPartSize is what one upload is allowed to hold in memory. A card window is
// hundreds of megabytes and arrives as a stream whose length nobody knows in advance, so
// it goes up in parts; eight megabytes is small enough that three hundred cameras cannot
// eat the gateway, and large enough that a ten-minute clip is a dozen requests, not a
// thousand.
const DefaultPartSize = 8 << 20

// DefaultRegion is what a request is signed for when the deployment names none. A provider
// that ignores regions accepts any; one that checks is named with FS_S3_REGION.
const DefaultRegion = "eu-central-1"

// maxAttempts is per request. Object storage answers 500 and 503 under its own load, and
// the alternative to trying again is telling a camera its evidence is lost.
const maxAttempts = 3

// responseHeaderTimeout is how long storage may take to start answering once a request has
// been written. It is the only clock on a request: the body of a part may take as long as
// the link needs, but a server that took it and went quiet must not hold an upload forever.
const responseHeaderTimeout = 2 * time.Minute

// idleConnsPerHost is how many connections to storage are kept open between requests. Every
// upload goes to one host, and the transport's default of two re-dials and re-handshakes TLS
// for each request past the second when a fleet uploads at once.
const idleConnsPerHost = 64

// minPartSize is S3's own rule, not ours: every part except the last.
const minPartSize = 5 << 20

type S3 struct {
	// Endpoint is the storage host, no bucket in it: https://fsn1.your-objectstorage.com.
	Endpoint string
	Bucket   string
	Region   string
	Key      string
	Secret   string
	// PartSize is both the part size and the ceiling on memory per upload. Zero means
	// DefaultPartSize.
	PartSize int64
	// Backoff is the wait before a second attempt; it doubles with the third.
	Backoff time.Duration
	HTTP    *http.Client
	Now     func() time.Time
}

func NewS3(s S3) (*S3, error) {
	if s.Endpoint == "" || s.Bucket == "" || s.Key == "" || s.Secret == "" {
		return nil, fmt.Errorf("s3: endpoint, bucket, key and secret are all required")
	}
	s.Endpoint = strings.TrimSuffix(s.Endpoint, "/")
	if !strings.Contains(s.Endpoint, "://") {
		s.Endpoint = "https://" + s.Endpoint
	}
	if s.Region == "" {
		s.Region = DefaultRegion
	}
	if s.PartSize <= 0 {
		s.PartSize = DefaultPartSize
	}
	if s.PartSize < minPartSize {
		// Every part but the last has to be at least five megabytes: a smaller setting
		// does not make uploads slower, it makes them fail on the last request.
		return nil, fmt.Errorf("s3: a part is at least %d bytes, got %d", minPartSize, s.PartSize)
	}
	if s.Backoff <= 0 {
		s.Backoff = 500 * time.Millisecond
	}
	if s.HTTP == nil {
		// No overall timeout: a part is megabytes over a link we do not control, and a
		// clock that cuts a good upload in half is worse than a slow one.
		transport := http.DefaultTransport.(*http.Transport).Clone()
		transport.ResponseHeaderTimeout = responseHeaderTimeout
		transport.MaxIdleConnsPerHost = idleConnsPerHost
		s.HTTP = &http.Client{Transport: transport}
	}
	if s.Now == nil {
		s.Now = time.Now
	}
	return &s, nil
}

func (s *S3) Put(key string, data []byte) error {
	_, _, err := s.send(http.MethodPut, key, "", data, ContentType(key))
	return err
}

// PutStream reads one part ahead. A file that fits in a part goes up as one PUT — which is
// every attachment and most event clips; only a real card window pays for multipart.
func (s *S3) PutStream(key string, r io.Reader) (int64, error) {
	// The buffer grows with what arrives: a small file does not pay for a whole part.
	var first bytes.Buffer
	n, err := io.CopyN(&first, r, s.PartSize)
	switch err {
	case nil: // A full part: there may be more, so this has to be multipart.
	case io.EOF:
		return n, s.Put(key, first.Bytes())
	default:
		return n, err
	}
	return s.multipart(key, first.Bytes(), r)
}

func readChunk(r io.Reader, buf []byte) (int, bool, error) {
	n := 0
	for n < len(buf) {
		m, err := r.Read(buf[n:])
		n += m
		if err != nil {
			if err == io.EOF {
				return n, true, nil
			}
			return n, false, err
		}
	}
	return n, false, nil
}

func (s *S3) multipart(key string, first []byte, r io.Reader) (int64, error) {
	uploadID, err := s.createUpload(key)
	if err != nil {
		return 0, err
	}

	total := int64(0)
	etags := make([]string, 0, 8)
	// A part is sent before the next is read, so one buffer holds every part after the first.
	buf := make([]byte, s.PartSize)
	last := false
	for part := first; ; {
		tag, err := s.uploadPart(key, uploadID, len(etags)+1, part)
		if err != nil {
			// The parts already up are charged for until something removes them, and the
			// camera will retry; abort is what keeps a failed morning from becoming a bill.
			s.abortUpload(key, uploadID)
			return total, err
		}
		etags = append(etags, tag)
		total += int64(len(part))
		if last {
			break
		}

		n, eof, err := readChunk(r, buf)
		if err != nil {
			s.abortUpload(key, uploadID)
			return total, err
		}
		if eof && n == 0 {
			break
		}
		part = buf[:n]
		last = eof
	}

	if err := s.completeUpload(key, uploadID, etags); err != nil {
		s.abortUpload(key, uploadID)
		return total, err
	}
	return total, nil
}

func (s *S3) createUpload(key string) (string, error) {
	_, body, err := s.send(http.MethodPost, key, "uploads=", nil, ContentType(key))
	if err != nil {
		return "", err
	}
	var out struct {
		UploadID string `xml:"UploadId"`
	}
	if err := xml.Unmarshal(body, &out); err != nil || out.UploadID == "" {
		return "", fmt.Errorf("s3: no upload id in the answer to %s: %w", key, err)
	}
	return out.UploadID, nil
}

func (s *S3) uploadPart(key, uploadID string, number int, part []byte) (string, error) {
	query := "partNumber=" + strconv.Itoa(number) + "&uploadId=" + escapeQuery(uploadID)
	resp, _, err := s.send(http.MethodPut, key, query, part, "")
	if err != nil {
		return "", err
	}
	tag := resp.Header.Get("ETag")
	if tag == "" {
		return "", fmt.Errorf("s3: part %d of %s came back without an ETag", number, key)
	}
	return tag, nil
}

func (s *S3) completeUpload(key, uploadID string, etags []string) error {
	var b strings.Builder
	b.WriteString("<CompleteMultipartUpload>")
	for i, tag := range etags {
		fmt.Fprintf(&b, "<Part><PartNumber>%d</PartNumber><ETag>%s</ETag></Part>", i+1, tag)
	}
	b.WriteString("</CompleteMultipartUpload>")

	_, body, err := s.send(http.MethodPost, key, "uploadId="+escapeQuery(uploadID), []byte(b.String()), "application/xml")
	if err != nil {
		return err
	}
	// The one S3 answer that lies with its status line: complete can return 200 and an
	// error document, because the connection has to stay open while the parts are joined.
	if bytes.Contains(body, []byte("<Error")) {
		return fmt.Errorf("s3: completing %s failed: %s", key, message(body))
	}
	return nil
}

func (s *S3) abortUpload(key, uploadID string) {
	_, _, _ = s.send(http.MethodDelete, key, "uploadId="+escapeQuery(uploadID), nil, "")
}

// send signs and performs one request, retrying what is worth retrying. The body is held
// as bytes rather than a reader for exactly that reason: a second attempt needs the first
// attempt's bytes.
func (s *S3) send(method, key, query string, body []byte, contentType string) (*http.Response, []byte, error) {
	url := s.Endpoint + "/" + s.Bucket + "/" + escapeKey(strings.TrimPrefix(key, "/"))
	if query != "" {
		url += "?" + query
	}
	hash := sha256Hex(body)

	var lastErr error
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		if attempt > 1 {
			time.Sleep(time.Duration(attempt-1) * s.Backoff)
		}
		req, err := http.NewRequest(method, url, bytes.NewReader(body))
		if err != nil {
			return nil, nil, err
		}
		req.ContentLength = int64(len(body))
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		sign(req, s.Region, s.Key, s.Secret, hash, s.Now())

		resp, err := s.HTTP.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		answer, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
		resp.Body.Close()
		if readErr != nil {
			err := fmt.Errorf("s3: %s %s: %s: reading response: %w", method, key, resp.Status, readErr)
			if resp.StatusCode < 300 || resp.StatusCode >= 500 || resp.StatusCode == http.StatusTooManyRequests {
				lastErr = err
				continue
			}
			return nil, nil, err
		}
		if resp.StatusCode >= 500 || resp.StatusCode == http.StatusTooManyRequests {
			lastErr = fmt.Errorf("s3: %s %s: %s %s", method, key, resp.Status, message(answer))
			continue
		}
		if resp.StatusCode >= 300 {
			// 403 on a signature, 404 on a bucket that is not there: trying again changes
			// nothing and only delays the log line that says what is wrong.
			return nil, nil, fmt.Errorf("s3: %s %s: %s %s", method, key, resp.Status, message(answer))
		}
		return resp, answer, nil
	}
	return nil, nil, fmt.Errorf("s3: %s %s gave up after %d attempts: %w", method, key, maxAttempts, lastErr)
}

// message digs the human sentence out of an S3 error document, because the status line
// alone never says which of the four things went wrong.
func message(body []byte) string {
	var out struct {
		Code    string `xml:"Code"`
		Message string `xml:"Message"`
	}
	if err := xml.Unmarshal(body, &out); err == nil && out.Message != "" {
		return out.Code + ": " + out.Message
	}
	return strings.TrimSpace(string(body))
}
