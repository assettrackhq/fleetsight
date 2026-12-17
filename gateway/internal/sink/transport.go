// How a batch reaches the platform: encoded once, signed, tried once and left to the spool when it fails.
// Retrying is safe because every item carries a key the platform is idempotent on.
package sink

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

const retries = 5

// firstBackoff is a variable so the tests can retry without waiting out real seconds.
var firstBackoff = 500 * time.Millisecond

// encoder is reused between batches, so a steady stream of reports stops allocating
// buffers once the first full batch has sized them.
type encoder struct {
	buf  bytes.Buffer
	json *json.Encoder
	mac  hash.Hash
	sig  []byte
}

// The encoder is always handled by pointer: its json.Encoder holds the address of its own
// buffer, and a copy of the struct would keep writing into the original.
func newEncoder(secret string) *encoder {
	e := &encoder{}
	e.json = json.NewEncoder(&e.buf)
	if secret != "" {
		e.mac = hmac.New(sha256.New, []byte(secret))
	}
	return e
}

// rejectedError is an answer retrying cannot change: the platform understood the batch and
// found it malformed or too large (400, 413, 422). The same bytes would be refused tomorrow.
// Every other status, 401, 403, 404 and 409 included, is a proxy, a secret being rotated or a
// route being deployed, and the batch is worth another try.
type rejectedError struct{ status string }

func (e *rejectedError) Error() string { return "platform refused the batch: " + e.status }

func countItems(b *contract.Batch) int {
	return len(b.Positions) + len(b.Events) + len(b.Media) + len(b.Health) + len(b.Uploads) + len(b.Usage) + len(b.Log)
}

func (s *Sink) post(ctx context.Context, b *contract.Batch) {
	items := countItems(b)
	s.enc.buf.Reset()
	if err := s.enc.json.Encode(b); err != nil {
		slog.Error("sink encode", slog.Any("err", err), slog.Int("items", items))
		s.dropped.Add(int64(items))
		return
	}
	body := s.enc.buf.Bytes()

	// A backlog means the platform is failing, and what is waiting is older than this batch:
	// retrying here would hold the loop for as long as the outage while the queue fills.
	// Going behind the backlog also keeps delivery oldest-first.
	if s.disk.waiting() > 0 {
		s.stash(body, items, nil)
		return
	}

	// With a spool one attempt is enough: a failure goes to disk and the replay timer retries
	// it, so this loop is free for the next batch. Without one the batch has nowhere else to
	// wait, and the retries stay.
	attempts := retries
	if s.disk != nil {
		attempts = 1
	}
	var err error
	delay := firstBackoff
	for attempt := 1; attempt <= attempts; attempt++ {
		if err = s.send(ctx, body); err == nil {
			s.sent.Add(int64(items))
			return
		}
		var rej *rejectedError
		if errors.As(err, &rej) {
			s.failed.Add(1)
			if s.disk == nil {
				s.dropped.Add(int64(items))
			} else if keepErr := s.disk.reject(body); keepErr != nil {
				slog.Error("a refused batch could not be set aside", slog.Any("err", keepErr))
				s.dropped.Add(int64(items))
			}
			slog.Error("platform refused a batch for good",
				slog.Any("err", err), slog.Int("items", items), slog.Int("bytes", len(body)))
			return
		}
		if ctx.Err() != nil || attempt == attempts {
			break
		}
		select {
		case <-ctx.Done():
		case <-time.After(jittered(delay)):
		}
		delay *= 2
	}
	s.failed.Add(1)
	s.stash(body, items, err)
}

// stash puts a batch the platform did not take on disk, to be tried again until it lands
// or the spool fills. Without a spool a morning of driving ends here.
func (s *Sink) stash(body []byte, items int, cause error) {
	if s.disk == nil {
		s.dropped.Add(int64(items))
	} else if keepErr := s.disk.keep(body); keepErr != nil {
		slog.Error("a batch could not even be spooled", slog.Any("err", keepErr), slog.Int("items", items))
		s.dropped.Add(int64(items))
	} else {
		s.spooled.Add(int64(items))
		s.stashed.Store(true)
	}
	if cause == nil {
		slog.Debug("batch queued behind the backlog", slog.Int("items", items))
		return
	}
	slog.Error("sink did not deliver a batch, it waits on disk",
		slog.Any("err", cause), slog.Int("items", items), slog.Int("bytes", len(body)))
}

func (s *Sink) send(ctx context.Context, body []byte) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.opts.URL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", userAgent)
	if s.enc.mac != nil {
		ts := strconv.FormatInt(s.opts.Now().Unix(), 10)
		req.Header.Set("X-FleetSight-Timestamp", ts)
		req.Header.Set("X-FleetSight-Signature", s.sign(ts, body))
	}

	resp, err := s.opts.Client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch code := resp.StatusCode; {
	case code < 300:
	case code == http.StatusBadRequest || code == http.StatusRequestEntityTooLarge || code == http.StatusUnprocessableEntity:
		return &rejectedError{status: resp.Status}
	case code == http.StatusUnauthorized || code == http.StatusForbidden:
		// Kept and tried again like any outage: the batches land once the secrets agree. The
		// count is what tells this apart from an outage on /healthz.
		s.denied.Add(1)
		return fmt.Errorf("platform answered %s: is FS_INGEST_SECRET the server's?", resp.Status)
	case code < 400:
		return fmt.Errorf("platform answered %s to %q and redirects are not followed: set the ingest URL to the final address",
			resp.Status, resp.Header.Get("Location"))
	default:
		return fmt.Errorf("platform answered %s", resp.Status)
	}
	return nil
}

// sign covers the timestamp as well as the body, so a captured batch cannot be replayed
// later as if it were fresh.
func (s *Sink) sign(ts string, body []byte) string {
	s.enc.mac.Reset()
	s.enc.mac.Write([]byte(ts))
	s.enc.mac.Write([]byte{'.'})
	s.enc.mac.Write(body)
	s.enc.sig = s.enc.mac.Sum(s.enc.sig[:0])
	return "sha256=" + hex.EncodeToString(s.enc.sig)
}
