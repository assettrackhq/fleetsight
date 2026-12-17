package decode

import "testing"

func TestVendorItemsSplitByIdAndRefuseAPartialOne(t *testing.T) {
	out := map[string]any{}
	if !vendorItems([]byte{0x00, 0x06, 0x00, 0x89, 0xff, 0xff, 0xff, 0xff}, out) || out["jt808.0xeb_0x0089"] != "ffffffff" {
		t.Fatalf("got %v", out)
	}
	if vendorItems([]byte{0x00, 0x09, 0x00, 0x89, 0xff}, map[string]any{}) {
		t.Fatal("a cut item was read")
	}
}
