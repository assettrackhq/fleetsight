package live

import (
	"bytes"
	"context"
	"fmt"
	"os/exec"
)

// KeyFrame is one key frame as the camera sent it: the codec's own bytes, parameter sets
// included, which is all a decoder needs to make one picture.
type KeyFrame struct {
	Data  []byte
	Codec uint8
}

// Grab asks for the next key frame a camera sends on a channel. It is armed before the
// playback is ordered, as the frame can arrive before the order's answer does. The
// returned cancel must be called once the caller stops waiting.
func (s *Server) Grab(ident string, channel int) (<-chan KeyFrame, func()) {
	key := chanKey(ident, channel)
	ch := make(chan KeyFrame, 1)
	s.mu.Lock()
	if s.grabs == nil {
		s.grabs = map[string]chan KeyFrame{}
	}
	s.grabs[key] = ch
	s.mu.Unlock()
	return ch, func() {
		s.mu.Lock()
		if s.grabs[key] == ch {
			delete(s.grabs, key)
		}
		s.mu.Unlock()
	}
}

// handOver gives a waiting Grab its key frame. Called with s.mu held.
func (s *Server) handOver(key string, data []byte, codec uint8) {
	ch, ok := s.grabs[key]
	if !ok {
		return
	}
	delete(s.grabs, key)
	ch <- KeyFrame{Data: append([]byte(nil), data...), Codec: codec}
}

// JPEG decodes one key frame into a picture. No stream is needed: a key frame stands alone.
func (s *Server) JPEG(ctx context.Context, f KeyFrame) ([]byte, error) {
	demuxer, ok := demuxerFor(f.Codec)
	if !ok {
		return nil, fmt.Errorf("unsupported codec %d", f.Codec)
	}
	cmd := exec.CommandContext(ctx, s.opts.FFmpeg, "-v", "error", "-f", demuxer, "-i", "pipe:0",
		"-frames:v", "1", "-q:v", "3", "-f", "image2", "-c:v", "mjpeg", "pipe:1")
	cmd.Stdin = bytes.NewReader(f.Data)
	var out bytes.Buffer
	var problems tail
	cmd.Stdout, cmd.Stderr = &out, &problems
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("ffmpeg: %w: %s", err, problems.String())
	}
	if out.Len() == 0 {
		return nil, fmt.Errorf("ffmpeg made no picture: %s", problems.String())
	}
	return out.Bytes(), nil
}
