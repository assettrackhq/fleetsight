// The sink sees every position from every camera, so its cost per batch is the gateway's floor.
// The platform here answers instantly; what is measured is our encoding and signing, not the network.
package sink

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

func samplePositions(n int) []contract.Position {
	at := time.Date(2026, 9, 19, 12, 0, 0, 0, time.UTC)
	out := make([]contract.Position, n)
	for i := range out {
		out[i] = contract.Position{
			Ident: "869951030000001", OccurredAt: at, ReceivedAt: at,
			Lat: 59.3293, Lon: 18.0686, SpeedKmh: 62.4,
			HeadingDeg: 90, AltitudeM: 120,
			Params: map[string]any{"position.valid": true, "engine.ignition.status": true},
		}
	}
	return out
}

// BenchmarkPostBatch is one full batch on its way to the platform: marshal, sign, send.
func BenchmarkPostBatch(b *testing.B) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	s := New(Options{URL: srv.URL, Secret: "bench", BatchMax: 200})
	batch := contract.Batch{Gateway: "bench", SentAt: time.Now(), Positions: samplePositions(200)}

	b.ReportAllocs()
	for b.Loop() {
		s.post(context.Background(), &batch)
	}
	if st := s.Stats(); st.Failed > 0 {
		b.Fatalf("the platform refused a batch: %+v", st)
	}
}
