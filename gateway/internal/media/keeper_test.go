package media

import (
	"errors"
	"strings"
	"testing"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
)

type rows []contract.Media

func (r *rows) Media(m contract.Media) { *r = append(*r, m) }

func TestAKeptFileIsAnnouncedWithWhatTheStoreWrote(t *testing.T) {
	dir, err := NewDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	var got rows
	k := Keeper{Store: dir, Sink: &got}
	m, err := k.Keep(contract.Media{Key: "1001:a.jpg", Ident: "1001", StorageKey: "1001/a.jpg", FileName: "a.jpg"},
		strings.NewReader("jpeg"))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0] != m || m.SizeBytes != 4 || m.Status != "ready" || m.ContentType != "image/jpeg" {
		t.Fatalf("row = %+v, published %+v", m, got)
	}
}

func TestAFileWithNowhereToGoIsNotAnnounced(t *testing.T) {
	var got rows
	_, err := Keeper{Sink: &got}.Keep(contract.Media{Ident: "1001", StorageKey: "1001/a.jpg"}, strings.NewReader("x"))
	if !errors.Is(err, ErrNoStore) || len(got) != 0 {
		t.Fatalf("err = %v, published %+v", err, got)
	}
}
