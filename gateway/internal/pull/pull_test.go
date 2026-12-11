package pull

import (
	"testing"
	"time"
)

func TestBySerialPrefersTheLatestPull(t *testing.T) {
	t0 := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	r := New(func() time.Time { return t0.Add(time.Hour) })
	r.Add(Pull{ID: "old", Ident: "cam", Serial: 7, Acked: true, At: t0})
	r.Add(Pull{ID: "new", Ident: "cam", Serial: 7, Acked: true, At: t0.Add(30 * time.Minute)})
	r.Add(Pull{ID: "mid", Ident: "cam", Serial: 7, Acked: true, At: t0.Add(10 * time.Minute)})
	r.Add(Pull{ID: "other", Ident: "cam2", Serial: 7, Acked: true, At: t0.Add(45 * time.Minute)})

	// Map order is random: a few lookups make a pick by luck visible.
	for range 50 {
		got, ok := r.BySerial("cam", 7)
		if !ok || got.ID != "new" {
			t.Fatalf("BySerial = %q, %v; want the latest pull, new", got.ID, ok)
		}
	}
	if _, ok := r.BySerial("cam", 8); ok {
		t.Fatal("a serial nobody used matched")
	}
}

// The pull is added before the order leaves and acknowledged after: a camera quick enough
// to finish in between answers with a serial the registry does not know yet.
func TestBySerialFindsAPullStillWaitingForItsAcknowledgement(t *testing.T) {
	r := New(nil)
	r.Add(Pull{ID: "waiting", Ident: "cam"})

	if got, ok := r.BySerial("cam", 5); !ok || got.ID != "waiting" {
		t.Fatalf("BySerial = %q, %v; want the pull waiting for its acknowledgement", got.ID, ok)
	}
	if _, ok := r.BySerial("cam2", 5); ok {
		t.Fatal("another camera's result matched")
	}

	r.Add(Pull{ID: "waiting", Ident: "cam", Serial: 9, Acked: true})
	if _, ok := r.BySerial("cam", 5); ok {
		t.Fatal("an acknowledged pull matched a serial it was not sent with")
	}
}
