package n9mlink

import (
	"github.com/assettrackhq/jt808/stream"
)

// detectCodec returns the codec named by a parameter set in an Annex-B access unit,
// or zero when the access unit holds none. H.264 is checked first: its SPS carries
// NAL type 7 with the forbidden bit clear. H.265 is only accepted for a base-layer
// VPS or SPS whose second header byte is 0x01, so H.264 slices that share those
// header bytes are not mistaken for H.265 parameter sets. The first parameter set
// settles the codec for the session.
func detectCodec(unit []byte) uint8 {
	for i := 0; i+3 < len(unit); i++ {
		if unit[i] != 0 || unit[i+1] != 0 {
			continue
		}
		var header int
		switch {
		case unit[i+2] == 1:
			header = i + 3
		case unit[i+2] == 0 && i+4 < len(unit) && unit[i+3] == 1:
			header = i + 4
		default:
			continue
		}
		if header >= len(unit) {
			return 0
		}
		b := unit[header]
		switch {
		case b&0x80 == 0 && b&0x1f == 7:
			return stream.CodecH264
		case (b == 0x40 || b == 0x42) && header+1 < len(unit) && unit[header+1] == 0x01:
			return stream.CodecH265
		}
		i = header
	}
	return 0
}
