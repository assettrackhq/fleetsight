// Where clip bytes land: a directory on the gateway's disk, behind the two methods a store needs.
package media

import (
	"bytes"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type Store interface {
	Put(key string, data []byte) error
	// PutStream is Put for bytes that arrive rather than bytes we have. A window pulled
	// off a card is hundreds of megabytes, and holding one in memory to hand it over is
	// how a gateway serving three hundred cameras dies on a busy morning. It returns what
	// it wrote, because the sender rarely says in advance.
	PutStream(key string, r io.Reader) (int64, error)
}

type Dir struct{ Root string }

func NewDir(root string) (*Dir, error) {
	if err := os.MkdirAll(root, 0o755); err != nil {
		return nil, err
	}
	return &Dir{Root: root}, nil
}

func (d *Dir) Put(key string, data []byte) error {
	_, err := d.PutStream(key, bytes.NewReader(data))
	return err
}

// PutStream writes through a temporary name and renames on success, so a reader never
// finds half a file under a key the platform has already been told about.
func (d *Dir) PutStream(key string, r io.Reader) (int64, error) {
	p, err := d.path(key)
	if err != nil {
		return 0, err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return 0, err
	}
	f, err := os.CreateTemp(filepath.Dir(p), ".partial-*")
	if err != nil {
		return 0, err
	}
	tmp := f.Name()
	n, err := io.Copy(f, r)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(tmp)
		return n, err
	}
	if err := os.Chmod(tmp, 0o644); err != nil {
		_ = os.Remove(tmp)
		return n, err
	}
	if err := os.Rename(tmp, p); err != nil {
		_ = os.Remove(tmp)
		return n, err
	}
	return n, nil
}

// path refuses a key that would land outside Root. Key already makes every segment safe;
// this holds for a caller that builds its key some other way.
func (d *Dir) path(key string) (string, error) {
	rel := filepath.FromSlash(key)
	if !filepath.IsLocal(rel) {
		return "", fmt.Errorf("media key %q leaves the store", key)
	}
	return filepath.Join(d.Root, rel), nil
}

// Key groups files by device and day so a lifecycle policy can delete a day at a time. The
// ident and the name come off the wire, so no segment of the key may climb out of its
// directory: a "/" in the ident keeps its structure ("sd/<id>"), anything else that names a
// parent, a drive or nothing is replaced.
func Key(ident string, at time.Time, name string) string {
	parts := strings.Split(ident, "/")
	for i, p := range parts {
		parts[i] = segment(p)
	}
	return fmt.Sprintf("%s/%s/%s", strings.Join(parts, "/"), at.UTC().Format("2006-01-02"), segment(lastSegment(name)))
}

// lastSegment is the name after the last separator of either kind: a camera that sends a
// Windows path means the file at its end.
func lastSegment(name string) string {
	if i := strings.LastIndexAny(name, `/\`); i >= 0 {
		return name[i+1:]
	}
	return name
}

func segment(s string) string {
	s = strings.Map(func(r rune) rune {
		if r == '\\' || r == 0 {
			return '_'
		}
		return r
	}, s)
	if s == "" || s == "." || s == ".." {
		return "_"
	}
	return s
}

func ContentType(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".mp4":
		return "video/mp4"
	case ".h264", ".264":
		return "video/h264"
	case ".wav":
		return "audio/wav"
	case ".txt":
		return "text/plain"
	}
	return "application/octet-stream"
}
