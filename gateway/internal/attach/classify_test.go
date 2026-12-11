package attach

import "testing"

func TestChannelComesOnlyFromAStandardName(t *testing.T) {
	cases := []struct {
		name    string
		file    string
		ident   string
		kind    string
		channel *int
	}{
		{"standard clip", "56010012345_2_1_7_20260919200000.mp4", "56010012345", "event_clip", ptr(2)},
		{"standard photo", "56010012345_0_65_7_20260919200000.jpg", "56010012345", "snapshot", ptr(0)},
		{"padded ident still matches", "0056010012345_3_1_7_x.mp4", "56010012345", "event_clip", ptr(3)},
		{"another device's name", "99999999999_2_1_7_x.mp4", "56010012345", "event_clip", nil},
		{"date-shaped name", "2024-11-22_10_00_00_data.txt", "1001", "snapshot", nil},
		{"no fields at all", "clip.mp4", "1001", "event_clip", nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			kind, ch := Classify(c.file, c.ident)
			if kind != c.kind {
				t.Fatalf("kind %q, want %q", kind, c.kind)
			}
			switch {
			case c.channel == nil && ch != nil:
				t.Fatalf("invented channel %d", *ch)
			case c.channel != nil && ch == nil:
				t.Fatalf("lost channel %d", *c.channel)
			case c.channel != nil && *ch != *c.channel:
				t.Fatalf("channel %d, want %d", *ch, *c.channel)
			}
		})
	}
}

func ptr[T any](v T) *T { return &v }
