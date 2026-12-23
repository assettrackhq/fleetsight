package n9mlink

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"os/exec"
	"testing"
	"time"

	"github.com/assettrackhq/jt808/stream"
	"github.com/assettrackhq/n9m"
)

// syntheticHevcCapture builds an N9M framed H.265 live capture without real camera
// bytes: key pictures carry VPS/SPS/PPS/IDR, non-key pictures carry a TRAIL slice,
// and fixed-size 0x00 '4' 'd' 'c' non-picture frames are interleaved like the
// recorder's capture.
func syntheticHevcCapture(t *testing.T) []byte {
	t.Helper()
	key := hevcNAL(0x40, "vps-synthetic")
	key = append(key, hevcNAL(0x42, "sps-synthetic")...)
	key = append(key, hevcNAL(0x44, "pps-synthetic")...)
	key = append(key, hevcNAL(0x26, "idr-synthetic")...)
	trail := hevcNAL(0x02, "trail-synthetic")

	out := n9mMediaPictureFrame(t, true, key)
	out = append(out, n9mNonPictureFrame(t)...)
	for i := 0; i < 22; i++ {
		if i == 11 {
			out = append(out, n9mMediaPictureFrame(t, true, key)...)
		} else {
			out = append(out, n9mMediaPictureFrame(t, false, trail)...)
		}
		out = append(out, n9mNonPictureFrame(t)...)
	}
	return out
}

func hevcNAL(header byte, filler string) []byte {
	return append([]byte{0, 0, 0, 1, header, 0x01}, []byte(filler)...)
}

// n9mNonPictureFrame is the fixed 224-byte 0x00 '4' 'd' 'c' payload the capture
// interleaves with its pictures: tag, 24-bit LE length 168, metadata and 168 bytes
// of non-picture data, wrapped in the same 0x0200 N9M frame header.
func n9mNonPictureFrame(t *testing.T) []byte {
	t.Helper()
	payload := make([]byte, 0, 224)
	payload = append(payload, 0x00, '4', 'd', 'c')
	payload = append(payload, 168, 0, 0)
	payload = append(payload, bytes.Repeat([]byte{0x11}, 49)...)
	payload = append(payload, bytes.Repeat([]byte{0x22}, 168)...)
	frame, err := n9m.AppendFrame(nil, payload)
	if err != nil {
		t.Fatal(err)
	}
	frame[1], frame[2] = 0x02, 0x00
	return frame
}

func TestN9MHevcSyntheticKeyPicture(t *testing.T) {
	raw := syntheticHevcCapture(t)
	if !bytes.Contains(raw, []byte{0x00, '4', 'd', 'c'}) {
		t.Fatal("synthetic capture lacks 0x00 '4' 'd' 'c' non-picture frames")
	}
	mr := n9m.NewMediaReader(bytes.NewReader(raw))
	keys, pictures := 0, 0
	for {
		pic, err := mr.Next()
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		pictures++
		if !pic.Key {
			continue
		}
		keys++
		if got := detectCodec(pic.AnnexB); got != stream.CodecH265 {
			t.Fatalf("key picture %d codec = %d, want H.265", keys, got)
		}
		for _, hdr := range [][]byte{
			{0, 0, 0, 1, 0x40, 0x01}, // VPS
			{0, 0, 0, 1, 0x42, 0x01}, // SPS
			{0, 0, 0, 1, 0x44, 0x01}, // PPS
			{0, 0, 0, 1, 0x26, 0x01}, // IDR
		} {
			if !bytes.Contains(pic.AnnexB, hdr) {
				t.Fatalf("key picture %d lacks NAL % x", keys, hdr)
			}
		}
	}
	if keys == 0 || pictures <= keys {
		t.Fatalf("synthetic stream read %d pictures with %d key pictures", pictures, keys)
	}
}

func TestDetectCodec(t *testing.T) {
	cases := []struct {
		name string
		unit []byte
		want uint8
	}{
		{
			name: "H.264 SPS",
			unit: []byte{0, 0, 0, 1, 0x67, 0x64, 0x00, 0x1f},
			want: stream.CodecH264,
		},
		{
			name: "H.264 key access unit",
			unit: []byte{
				0, 0, 0, 1, 0x67, 0x42, 0x00, 0x1f,
				0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80,
				0, 0, 0, 1, 0x65, 0x88,
			},
			want: stream.CodecH264,
		},
		{
			name: "H.264 P-slice 0x41",
			unit: []byte{0, 0, 0, 1, 0x41, 0x9a, 0x00, 0x00},
			want: 0,
		},
		{
			name: "H.264 P-slice 0x42",
			unit: []byte{0, 0, 1, 0x42, 0x9a, 0x00, 0x00},
			want: 0,
		},
		{
			name: "H.265 VPS",
			unit: []byte{0, 0, 0, 1, 0x40, 0x01, 0x0c, 0x01},
			want: stream.CodecH265,
		},
		{
			name: "H.265 SPS",
			unit: []byte{0, 0, 1, 0x42, 0x01, 0x01, 0x60},
			want: stream.CodecH265,
		},
		{
			name: "H.265 key picture with parameter sets",
			unit: []byte{0, 0, 0, 1, 0x40, 0x01, 0, 0, 0, 1, 0x42, 0x01, 0, 0, 0, 1, 0x44, 0x01, 0, 0, 0, 1, 0x26, 0x01},
			want: stream.CodecH265,
		},
		{
			name: "neither",
			unit: []byte{0, 0, 0, 1, 0x68, 0xee, 0x3c, 0x80},
			want: 0,
		},
		{
			name: "empty",
			unit: nil,
			want: 0,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := detectCodec(tc.unit); got != tc.want {
				t.Fatalf("detectCodec(% x) = %d, want %d", tc.unit, got, tc.want)
			}
		})
	}
}

// An H.264 recorder whose first picture is a non-key P-slice must not be settled as
// H.265; the later key picture with its SPS names the codec.
func TestFeedFrameDetectsH264AfterNonKeySlice(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	_, _, name := startAnsweredLive(t, r)
	media := openMediaConnection(t, r.addr, name)

	nonKey := n9mMediaPictureFrame(t, false, []byte{0, 0, 0, 1, 0x41, 0x9a, 0x00, 0x00})
	if _, err := media.Write(nonKey); err != nil {
		t.Fatal(err)
	}
	// A second non-key slice without a parameter set also leaves detection unknown.
	if _, err := media.Write(n9mMediaPictureFrame(t, false, []byte{0, 0, 0, 1, 0x42, 0x9a, 0x00, 0x00})); err != nil {
		t.Fatal(err)
	}
	if _, err := media.Write(n9mKeyPicture(t)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the H.264 codec to be detected", func() bool {
		r.srv.liveMu.Lock()
		defer r.srv.liveMu.Unlock()
		sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
		return sess != nil && sess.codec == stream.CodecH264
	})
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// A recorder sends SPS/PPS in a 3dc non-key picture ahead of an IDR-only 2dc key
// picture. The non-key picture settles the codec but is not fed; the key picture then
// opens the writer without carrying a parameter set of its own.
func TestFeedFrameUsesNonKeyParameterSetAndFeedsIdrOnlyKey(t *testing.T) {
	r := newLiveRig(t, time.Hour, nil)
	_, _, name := startAnsweredLive(t, r)
	media := openMediaConnection(t, r.addr, name)

	paramSet := []byte{
		0, 0, 0, 1, 0x67, 0x42, 0x00, 0x1f,
		0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80,
	}
	if _, err := media.Write(n9mMediaPictureFrame(t, false, paramSet)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the H.264 codec from the non-key parameter set", func() bool {
		r.srv.liveMu.Lock()
		defer r.srv.liveMu.Unlock()
		sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
		return sess != nil && sess.codec == stream.CodecH264
	})
	r.srv.liveMu.Lock()
	sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
	pictures := int64(-1)
	if sess != nil {
		pictures = sess.clock.Pictures()
	}
	r.srv.liveMu.Unlock()
	if pictures != 0 {
		t.Fatalf("non-key picture before the codec was known advanced the clock to picture %d", pictures)
	}

	idr := append([]byte{0, 0, 0, 1, 0x65, 0x88}, []byte("idr-only")...)
	if _, err := media.Write(n9mMediaPictureFrame(t, true, idr)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the IDR-only key picture to open the live writer", func() bool {
		return r.streams.Streaming(liveIdent, 1)
	})
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// A key picture that never has a parameter set still opens the writer: the codec
// falls back to H.264 and one INFO line names the recorder and its channel.
func TestFeedFrameFallsBackToH264WithoutParameterSet(t *testing.T) {
	capture := &logCapture{}
	old := slog.Default()
	slog.SetDefault(slog.New(capture))
	t.Cleanup(func() { slog.SetDefault(old) })

	r := newLiveRig(t, time.Hour, nil)
	_, _, name := startAnsweredLive(t, r)
	media := openMediaConnection(t, r.addr, name)

	idr := n9mMediaPictureFrame(t, true, append([]byte{0, 0, 0, 1, 0x65, 0x88}, []byte("idr-only")...))
	for i := 0; i < 2; i++ {
		if _, err := media.Write(idr); err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "the fallback key pictures to open the live writer", func() bool {
		r.srv.liveMu.Lock()
		defer r.srv.liveMu.Unlock()
		sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
		return sess != nil && sess.clock.Pictures() >= 2 && r.streams.Streaming(liveIdent, 1)
	})
	r.srv.liveMu.Lock()
	sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
	codec := uint8(0)
	if sess != nil {
		codec = sess.codec
	}
	r.srv.liveMu.Unlock()
	if codec != stream.CodecH264 {
		t.Fatalf("session codec = %d, want H.264", codec)
	}
	logs := capture.matching("n9m live codec unknown; falling back to H.264")
	if len(logs) != 1 {
		t.Fatalf("fallback log lines: %+v", logs)
	}
	if logs[0].level != slog.LevelInfo || logs[0].ident != liveIdent || logs[0].channel != 1 {
		t.Fatalf("fallback log line: %+v", logs[0])
	}
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}

// The synthetic H.265 capture still settles as H.265 and reaches the live writer, which
// hands the stream to ffmpeg; without ffmpeg there is no writer to reach.
func TestFeedFrameKeepsH265SyntheticStream(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg is not installed")
	}
	r := newLiveRig(t, time.Hour, nil)
	_, _, name := startAnsweredLive(t, r)
	media := openMediaConnection(t, r.addr, name)
	if _, err := media.Write(syntheticHevcCapture(t)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the H.265 codec and live writer", func() bool {
		r.srv.liveMu.Lock()
		defer r.srv.liveMu.Unlock()
		sess := r.srv.liveSessions[liveKey{liveIdent, 1}]
		return sess != nil && sess.codec == stream.CodecH265 && r.streams.Streaming(liveIdent, 1)
	})
	if err := r.srv.Live(context.Background(), liveIdent, 1, false, false, true); err != nil {
		t.Fatalf("stop: %v", err)
	}
}
