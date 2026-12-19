package live

import "github.com/assettrackhq/jt808/stream"

// feedWriter marks the writer fed by a protocol listener that reads its own media
// connection instead of JT/T 1078. One marker serves every such recorder: the channel
// is still the map key, and a new media session for it continues the same HLS output.
var feedWriter = new(struct{})

// Feed writes one Annex-B access unit from a recorder whose media connection this
// package did not read. The caller splits the NAL units and supplies the synthesized
// presentation time in the millisecond unit a camera's own clock uses, so the stream
// takes the same writer, recording and keyframe path as a JT/T 1078 camera.
func (s *Server) Feed(ident string, channel int, unit []byte, keyFrame bool, at uint64) error {
	return s.push(feedWriter, ident, channel, stream.CodecH264, unit, keyFrame, at)
}

// EndFeed ends the writer for a channel fed through Feed, as a media connection closing
// ends one for a JT/T 1078 camera.
func (s *Server) EndFeed(ident string, channel int) {
	key := chanKey(ident, channel)
	s.mu.Lock()
	w := s.writers[key]
	if w == nil || w.owner != feedWriter {
		if s.refused[key] == feedWriter {
			delete(s.refused, key)
		}
		s.mu.Unlock()
		return
	}
	delete(s.writers, key)
	delete(s.refused, key)
	s.kept.Add(1)
	s.mu.Unlock()
	w.stop()
	s.kept.Done()
}
