package n9mlink

import (
	"os"
	"testing"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/clock"
)

func TestMain(m *testing.M) {
	old := zoneWait
	zoneWait = 50 * time.Millisecond
	code := m.Run()
	zoneWait = old
	os.Exit(code)
}

func TestN9MTimeBearingFramesWaitForTheZoneAnswer(t *testing.T) {
	old := zoneWait
	zoneWait = 2 * time.Second
	t.Cleanup(func() { zoneWait = old })
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	c, frames := connectTestRecorder(t, addr)

	// UTC+3 recorder, 45 and 30 minutes late, before the OFS answer.
	sendJSON(t, c, syntheticIOPositionFrame("20261223141500", 1))
	sendJSON(t, c, syntheticIOPositionFrame("20261223143000", 0))
	sendJSON(t, c, string(sample(t, "keepalive.json")))
	if ack := readJSON(t, frames); ack["OPERATION"] != "KEEPALIVE" {
		t.Fatalf("keepalive while holding got %v", ack)
	}
	time.Sleep(120 * time.Millisecond)
	if got := len(plat.positions()); got != 0 {
		t.Fatalf("%d positions emitted before the zone answer", got)
	}
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	sendJSON(t, c, string(sample(t, "keepalive.json")))
	if ack := readJSON(t, frames); ack["OPERATION"] != "KEEPALIVE" {
		t.Fatalf("keepalive after zone answer got %v", ack)
	}
	got := waitPositions(t, plat, 2)
	want1 := time.Date(2026, 12, 23, 11, 15, 0, 0, time.UTC)
	want2 := time.Date(2026, 12, 23, 11, 30, 0, 0, time.UTC)
	if !got[0].OccurredAt.Equal(want1) || !got[1].OccurredAt.Equal(want2) {
		t.Fatalf("held positions at %s, %s; want %s, %s", got[0].OccurredAt, got[1].OccurredAt, want1, want2)
	}
}

func TestN9MAlarmAndBinaryFramesWaitForTheZoneAnswer(t *testing.T) {
	old := zoneWait
	zoneWait = 2 * time.Second
	t.Cleanup(func() { zoneWait = old })
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	c, frames := connectTestRecorder(t, addr)
	p := `{"C":0,"H":0,"J":"151.209290","S":0,"T":"20261223141500","V":0,"W":"-33.868820"}`
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", 1798024500, p, ""))
	if _, err := c.Write(binaryFrames(t)[0]); err != nil {
		t.Fatal(err)
	}
	sendJSON(t, c, string(sample(t, "keepalive.json")))
	_ = readJSON(t, frames)
	time.Sleep(120 * time.Millisecond)
	if got := len(plat.positions()); got != 0 {
		t.Fatalf("%d alarm/binary positions emitted before the zone answer", got)
	}
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	got := waitPositions(t, plat, 2)
	want := time.Date(2026, 12, 23, 11, 15, 0, 101_000_000, time.UTC)
	if !got[0].OccurredAt.Equal(want) {
		t.Fatalf("held alarm at %s, want %s", got[0].OccurredAt, want)
	}
}

func TestN9MHeldFramesAreReleasedByTheTimer(t *testing.T) {
	old := zoneWait
	zoneWait = 200 * time.Millisecond
	t.Cleanup(func() { zoneWait = old })
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	c, frames := connectTestRecorder(t, addr)
	sendJSON(t, c, syntheticIOPositionFrame("20261223115500", 1))
	p := `{"C":0,"H":0,"J":"151.209290","S":0,"T":"20261223115500","V":0,"W":"-33.868820"}`
	sendJSON(t, c, syntheticAlarmFrame(0, 1, 1, "3f2a1c9e-7b6d-4e5f-8a9b-0c1d2e3f4a5b", 1798026900, p, ""))
	sendJSON(t, c, string(sample(t, "keepalive.json")))
	_ = readJSON(t, frames)
	time.Sleep(80 * time.Millisecond)
	if got := len(plat.positions()); got != 0 {
		t.Fatalf("%d positions emitted before the timer", got)
	}
	got := waitPositions(t, plat, 2)
	for i, p := range got[:2] {
		if !p.OccurredAt.Equal(time.Date(2026, 12, 23, 11, 55, 0, 0, time.UTC)) &&
			!p.OccurredAt.Equal(time.Date(2026, 12, 23, 11, 55, 0, 101_000_000, time.UTC)) {
			t.Fatalf("timer-released position %d at %s", i, p.OccurredAt)
		}
	}
}

func TestN9MHeldFramesAreReleasedWhenTheRecorderCloses(t *testing.T) {
	old := zoneWait
	zoneWait = 2 * time.Second
	t.Cleanup(func() { zoneWait = old })
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	c, frames := connectTestRecorder(t, addr)
	sendJSON(t, c, syntheticIOPositionFrame("20261223120000", 1))
	sendJSON(t, c, string(sample(t, "keepalive.json")))
	_ = readJSON(t, frames)
	time.Sleep(120 * time.Millisecond)
	if got := len(plat.positions()); got != 0 {
		t.Fatalf("%d positions emitted before close", got)
	}
	_ = c.Close()
	got := waitPositions(t, plat, 1)
	want := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	if !got[0].OccurredAt.Equal(want) {
		t.Fatalf("close-released position at %s, want %s", got[0].OccurredAt, want)
	}
}

func TestN9MSavedZoneHoldsUntilTheAnswer(t *testing.T) {
	old := zoneWait
	zoneWait = 2 * time.Second
	t.Cleanup(func() { zoneWait = old })
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	books.Declare("00D204C553", 5*time.Hour)
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	c, frames := connectTestRecorder(t, addr)
	// The recorder now runs at +3 but its saved zone is +5.
	sendJSON(t, c, syntheticIOPositionFrame("20261223150000", 1))
	sendJSON(t, c, syntheticIOPositionFrame("20261223141500", 0))
	sendJSON(t, c, syntheticIOPositionFrame("20261223120000", 0))
	sendJSON(t, c, string(sample(t, "keepalive.json")))
	if ack := readJSON(t, frames); ack["OPERATION"] != "KEEPALIVE" {
		t.Fatalf("sync keepalive got %v", ack)
	}
	time.Sleep(120 * time.Millisecond)
	if got := len(plat.positions()); got != 0 {
		t.Fatalf("%d positions stored before the recorder's new OFS answer", got)
	}
	sendJSON(t, c, `{"MODULE":"CONFIGMODEL","OPERATION":"GET","PARAMETER":{"MDVR":{"TIMEP":{"OFS":180}}},"SESSION":"s1"}`)
	sendJSON(t, c, string(sample(t, "keepalive.json")))
	if ack := readJSON(t, frames); ack["OPERATION"] != "KEEPALIVE" {
		t.Fatalf("keepalive after OFS got %v", ack)
	}
	got := waitPositions(t, plat, 3)
	want := []time.Time{
		time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC),
		time.Date(2026, 12, 23, 11, 15, 0, 0, time.UTC),
		time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC),
	}
	for i := range want {
		if !got[i].OccurredAt.Equal(want[i]) {
			t.Fatalf("position %d stored at %s, want %s", i, got[i].OccurredAt, want[i])
		}
	}
}

func TestN9MSavedZoneServesAfterTheTimer(t *testing.T) {
	old := zoneWait
	zoneWait = 200 * time.Millisecond
	t.Cleanup(func() { zoneWait = old })
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	books.Declare("00D204C553", 5*time.Hour)
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	c, frames := connectTestRecorder(t, addr)
	sendJSON(t, c, syntheticIOPositionFrame("20261223170000", 1))
	sendJSON(t, c, string(sample(t, "keepalive.json")))
	_ = readJSON(t, frames)
	time.Sleep(80 * time.Millisecond)
	if got := len(plat.positions()); got != 0 {
		t.Fatalf("%d positions stored before the timer", got)
	}
	got := waitPositions(t, plat, 1)
	want := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	if !got[0].OccurredAt.Equal(want) {
		t.Fatalf("timer-released saved zone stored at %s, want %s", got[0].OccurredAt, want)
	}
}

func TestN9MReconnectingBeforeOFSStoresHeldFramesOnClose(t *testing.T) {
	old := zoneWait
	zoneWait = 2 * time.Second
	t.Cleanup(func() { zoneWait = old })
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	books.Declare("00D204C553", 3*time.Hour)
	addr, plat, _, _ := newRigAt(t, clk.now, books)
	for i := range 3 {
		c, frames := connectTestRecorder(t, addr)
		wall := time.Date(2026, 12, 23, 12, i, 0, 0, time.UTC).Add(3 * time.Hour).Format("20060102150405")
		sendJSON(t, c, syntheticIOPositionFrame(wall, i%2))
		sendJSON(t, c, string(sample(t, "keepalive.json")))
		_ = readJSON(t, frames)
		if got := len(plat.positions()); got != i {
			t.Fatalf("connection %d stored %d positions, want %d", i, got, i)
		}
		_ = c.Close()
		want := time.Date(2026, 12, 23, 12, i, 0, 0, time.UTC)
		got := waitPositions(t, plat, i+1)
		if !got[i].OccurredAt.Equal(want) {
			t.Fatalf("connection %d released at %s, want %s", i, got[i].OccurredAt, want)
		}
	}
}

func TestN9MHeldFramesBoundReleasesInOrderWithoutLoss(t *testing.T) {
	old := zoneWait
	zoneWait = 5 * time.Second
	t.Cleanup(func() { zoneWait = old })
	clk := &fixedClock{at: time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)}
	books, err := clock.Open("")
	if err != nil {
		t.Fatal(err)
	}
	addr2, plat2, _, _ := newRigAt(t, clk.now, books)
	c2, _ := connectTestRecorder(t, addr2)
	for i := range maxHeldFrames + 1 {
		sec := (i % 50) + 1
		wall := time.Date(2026, 12, 23, 12, 0, sec, 0, time.UTC).Format("20060102150405")
		sendJSON(t, c2, syntheticIOPositionFrame(wall, 0))
	}
	got := waitPositions(t, plat2, maxHeldFrames+1)
	if len(got) < maxHeldFrames+1 {
		t.Fatalf("only %d of %d bounded positions delivered", len(got), maxHeldFrames+1)
	}
}
