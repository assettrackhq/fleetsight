package live

import (
	"strings"
	"testing"
)

// Every frame is stamped by its count at the camera's rate, the rate -framerate named.
func TestInputArgsCarryTheRateInTheTimestampExpression(t *testing.T) {
	t.Parallel()
	args := strings.Join(inputArgs("h264", 15), " ")
	for _, want := range []string{
		"-framerate 15 ",
		"setts=pts=N/(15*TB):dts=N/(15*TB)",
	} {
		if !strings.Contains(args, want) {
			t.Fatalf("input arguments lack %q: %q", want, args)
		}
	}
}
