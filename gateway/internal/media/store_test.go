package media

import (
	"strings"
	"testing"
	"time"
)

func TestKeyKeepsEverySegmentInsideItsDirectory(t *testing.T) {
	at := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	cases := []struct{ ident, name, want string }{
		{"00000001", "win.mp4", "00000001/2026-12-09/win.mp4"},
		{"sd/abc", "a.jpg", "sd/abc/2026-12-09/a.jpg"},
		{"../../etc", "x", "_/_/etc/2026-12-09/x"},
		{"..", "x", "_/2026-12-09/x"},
		{"", "x", "_/2026-12-09/x"},
		{"a//b", "x", "a/_/b/2026-12-09/x"},
		{`a\..\b`, "x", "a_.._b/2026-12-09/x"},
		{"cam", "../../passwd", "cam/2026-12-09/passwd"},
		{"cam", "..", "cam/2026-12-09/_"},
		{"cam", "", "cam/2026-12-09/_"},
		{"cam", `C:\clips\one.mp4`, "cam/2026-12-09/one.mp4"},
	}
	for _, c := range cases {
		got := Key(c.ident, at, c.name)
		if got != c.want {
			t.Errorf("Key(%q, %q) = %q, want %q", c.ident, c.name, got, c.want)
		}
		for _, seg := range strings.Split(got, "/") {
			if seg == "" || seg == ".." || seg == "." {
				t.Errorf("Key(%q, %q) = %q has the segment %q", c.ident, c.name, got, seg)
			}
		}
	}
}
