package mapping

import (
	"testing"
	"time"

	"github.com/assettrackhq/teltonika"
)

func TestFMC6xxProfile(t *testing.T) {
	received := time.Unix(0, 0)
	record := func(id uint16, v uint64) *teltonika.Record {
		return &teltonika.Record{GPS: fixGPS, IOs: []teltonika.IO{{ID: id, Width: 1, Value: v}}}
	}

	pos, _ := fmc6xx().Map("id", record(71, 2), "live", received)
	eq(t, "position.valid", pos.Params["position.valid"], false)
	eq(t, "teltonika.71", pos.Params["teltonika.71"], uint64(2))

	pos, _ = fmc6xx().Map("id", record(71, 3), "live", received)
	eq(t, "position.valid", pos.Params["position.valid"], true)

	pos, _ = fmc6xx().Map("id", record(69, 2), "live", received)
	eq(t, "fmc6xx ignores IO 69", pos.Params["position.valid"], true)

	pos, _ = Default().Map("id", record(69, 2), "live", received)
	eq(t, "fmb reads IO 69", pos.Params["position.valid"], false)

	pos, _ = Table{}.Map("id", record(69, 2), "live", received)
	eq(t, "zero Table reads as fmb", pos.Params["position.valid"], false)
}
