// What the platform actually receives: the whole batch, and a signature it can check.
// The buffer is reused between batches, so "the second batch is also complete" is the real test.
package sink

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/contract"
)

func TestEveryBatchArrivesWholeAndSigned(t *testing.T) {
	const secret = "shh"
	var (
		mu      sync.Mutex
		bodies  [][]byte
		headers []http.Header
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		bodies = append(bodies, body)
		headers = append(headers, r.Header.Clone())
		mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	s := New(Options{URL: srv.URL, Secret: secret})
	for i := range 2 {
		batch := contract.Batch{
			Gateway: "test", SentAt: time.Now(),
			Positions: samplePositions(i + 1),
		}
		s.post(context.Background(), &batch)
	}

	if len(bodies) != 2 {
		t.Fatalf("the platform saw %d batches", len(bodies))
	}
	for i, body := range bodies {
		var got contract.Batch
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatalf("batch %d is not readable JSON: %v", i, err)
		}
		if len(got.Positions) != i+1 {
			t.Fatalf("batch %d carried %d positions, sent %d", i, len(got.Positions), i+1)
		}
		ts := headers[i].Get("X-Routly-Timestamp")
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(ts))
		mac.Write([]byte{'.'})
		mac.Write(body)
		want := "sha256=" + hex.EncodeToString(mac.Sum(nil))
		if got := headers[i].Get("X-Routly-Signature"); got != want {
			t.Fatalf("batch %d signature %q, want %q", i, got, want)
		}
	}
	if st := s.Stats(); st.Sent != 3 || st.Failed != 0 {
		t.Fatalf("counters: %+v", st)
	}
}

func TestAGivenUpBatchIsCounted(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "no", http.StatusInternalServerError)
	}))
	defer srv.Close()

	s := New(Options{URL: srv.URL})
	// The retry gap doubles from half a second; cancelling keeps the test short and
	// takes the same path a shutdown does.
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	batch := contract.Batch{Gateway: "test", Positions: samplePositions(1)}
	s.post(ctx, &batch)

	if st := s.Stats(); st.Failed != 1 || st.Sent != 0 {
		t.Fatalf("a refused batch must be counted as failed, not sent: %+v", st)
	}
}

func TestARefusalRetryingCannotChangeIsNotRetried(t *testing.T) {
	defer func(was time.Duration) { firstBackoff = was }(firstBackoff)
	firstBackoff = 5 * time.Millisecond
	for status, retried := range map[int]bool{
		http.StatusBadRequest:            false,
		http.StatusUnprocessableEntity:   false,
		http.StatusRequestEntityTooLarge: false,
		http.StatusUnauthorized:          true,
		http.StatusForbidden:             true,
		http.StatusNotFound:              true,
		http.StatusConflict:              true,
		http.StatusInternalServerError:   true,
		http.StatusTooManyRequests:       true,
		http.StatusRequestTimeout:        true,
	} {
		// A retryable status is tried once and goes to the spool for the replay path.
		var hits atomic.Int64
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			hits.Add(1)
			w.WriteHeader(status)
		}))
		dir := t.TempDir()
		s := New(Options{URL: srv.URL, SpoolDir: dir, SpoolMaxBytes: 1 << 20})
		ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
		s.post(ctx, &contract.Batch{Gateway: "test", Positions: samplePositions(1)})
		cancel()
		srv.Close()

		if hits.Load() != 1 {
			t.Fatalf("status %d: %d requests, want one", status, hits.Load())
		}
		aside, _ := filepath.Glob(filepath.Join(dir, "*.rejected"))
		if retried == (len(aside) == 1) || s.Stats().Waiting == 1 != retried {
			t.Fatalf("status %d: set aside %v, waiting %d", status, aside, s.Stats().Waiting)
		}
		denied := status == http.StatusUnauthorized || status == http.StatusForbidden
		if (s.Stats().Denied == 1) != denied {
			t.Fatalf("status %d: denied %d, want it counted only for a signature refused", status, s.Stats().Denied)
		}
	}
}
