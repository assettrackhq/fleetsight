package decode

import (
	"encoding/hex"
	"testing"

	"github.com/assettrackhq/jt808/jsatl"
)

func TestAlarmParamsNameTheCabCameraCovered(t *testing.T) {
	// The report a camera sent when its cab lens was covered: vendor code 0x13, four files.
	data, _ := hex.DecodeString("0000002b001301000000000000006b031db05f01402995261202180154000031313037333532261202180154000400")
	out := map[string]any{}
	if !alarmParams(jsatl.ExtDMS, data, out) {
		t.Fatal("not read as an alarm")
	}
	want := map[string]any{
		"dms.alarm.type": "lens blocked", "dms.alarm.id": uint32(0x2b), "dms.alarm.state": "none",
		"dms.alarm.level": "severe", "dms.alarm.altitude": uint16(107), "dms.alarm.file.count": uint8(4),
		"dms.alarm.number": "1107352-20261202180154-00",
	}
	for k, v := range want {
		if out[k] != v {
			t.Errorf("%s = %#v, want %#v", k, out[k], v)
		}
	}
}

func TestVendorItemsSplitByIdAndRefuseAPartialOne(t *testing.T) {
	out := map[string]any{}
	if !vendorItems([]byte{0x00, 0x06, 0x00, 0x89, 0xff, 0xff, 0xff, 0xff}, out) || out["jt808.0xeb_0x0089"] != "ffffffff" {
		t.Fatalf("got %v", out)
	}
	if vendorItems([]byte{0x00, 0x09, 0x00, 0x89, 0xff}, map[string]any{}) {
		t.Fatal("a cut item was read")
	}
}

func TestStatusParamsReadTheWord(t *testing.T) {
	out := map[string]any{}
	statusParams(0x003c1003, out)
	if out["engine.ignition.status"] != true || out["position.valid"] != true || out["door.lock.status"] != true || out["gnss.constellation.enum"] != "BeiDou+GLONASS+GPS+Galileo" {
		t.Fatalf("got %v", out)
	}
}
