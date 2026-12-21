package n9mlink

import (
	"bufio"
	"io"

	"github.com/assettrackhq/n9m"
)

// skipNonPictureFrames drops 0x0200 frames the N9M live capture interleaves with its
// pictures: fixed-size frames tagged 0x00 '4' 'd' 'c', which n9m.MediaReader does not
// accept and which are not Annex-B pictures. Raw Annex-B streams pass through untouched.
func skipNonPictureFrames(r io.Reader) io.Reader {
	br, ok := r.(*bufio.Reader)
	if !ok {
		br = bufio.NewReader(r)
	}
	return &mediaFrames{br: br}
}

type mediaFrames struct {
	br      *bufio.Reader
	fr      *n9m.FrameReader
	checked bool
	raw     bool
	pending []byte
	err     error
}

func (m *mediaFrames) Read(p []byte) (int, error) {
	if len(m.pending) == 0 && m.err == nil {
		if !m.checked {
			m.checked = true
			b, err := m.br.Peek(1)
			if len(b) == 0 {
				m.err = err
			} else if b[0] != 0x08 {
				m.raw = true
			} else {
				m.fr = n9m.NewFrameReader(m.br)
			}
		}
		if m.err == nil && !m.raw {
			for len(m.pending) == 0 && m.err == nil {
				payload, err := m.fr.Next()
				if err != nil {
					m.err = err
					break
				}
				if m.fr.Type() == n9m.FrameTypeMedia && len(payload) >= 4 &&
					payload[0] == 0x00 && payload[1] == '4' && payload[2] == 'd' && payload[3] == 'c' {
					continue
				}
				m.pending = append(m.pending, m.fr.Header()...)
				m.pending = append(m.pending, payload...)
			}
		}
	}
	if len(m.pending) > 0 {
		n := copy(p, m.pending)
		m.pending = m.pending[n:]
		return n, nil
	}
	if m.err != nil {
		return 0, m.err
	}
	return m.br.Read(p)
}
