// What an uploaded card window means: a key in the store and a clip row on the platform.
// The session above knows bytes and paths; only this file knows what a file is for.
package ftp

import (
	"io"
	"log/slog"
	"path"
	"strings"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"github.com/assettrackhq/fleetsight/gateway/internal/pull"
)

// Collector turns FTP uploads into the contract. It is wired into Options by the caller,
// which is what keeps the protocol above testable without a store or a platform.
type Collector struct {
	// Files counts the file against the camera that asked for it. The FTP session itself
	// is not counted: its commands are a few hundred bytes next to the file.
	Files media.Keeper
	// Pulls is what the directory name is looked up in: the camera knows nothing about
	// vehicles, and the platform's request id is the only thing both ends share.
	Pulls *pull.Registry
}

// Started announces a clip that is on its way. The row exists before the bytes do so the
// screen can say "transferring" from the first packet rather than from a guess.
func (c Collector) Started(u Upload) { c.Files.Publish(c.media(u, 0, "uploading")) }

// Ended closes the row Started opened. A failed transfer keeps nothing, so its size is zero.
func (c Collector) Ended(u Upload, err error) {
	if err != nil {
		c.Files.Publish(c.media(u, 0, "failed"))
		return
	}
	c.Files.Publish(c.media(u, u.Size, "ready"))
}

// Put streams the file into the store under the key the platform will be told about.
func (c Collector) Put(u Upload, r io.Reader) (int64, error) {
	if c.Files.Store == nil {
		// Reading the body anyway would let the camera believe the file arrived. Refusing
		// is what makes it try again against a gateway that has a shelf.
		slog.Error("ftp upload with no store configured", slog.String("file", u.Name))
		return 0, media.ErrNoStore
	}
	id := RequestID(u.Dir)
	p, ok := c.pull(id)
	if !ok {
		slog.Debug("ftp upload matches no pull request, its bytes are not counted against a camera",
			slog.String("requestId", id), slog.String("file", u.Name))
	}
	return c.Files.Put(p.Ident, c.key(u), r)
}

func (c Collector) media(u Upload, size int64, status string) contract.Media {
	id := RequestID(u.Dir)
	p, _ := c.pull(id)
	channel := c.channel(p, u)
	return contract.Media{
		// The key is the request and the file name: the same file redelivered has to
		// land on the same row, and the camera names its own files.
		Key:         "sd:" + id + ":" + u.Name,
		Ident:       p.Ident,
		Kind:        "sd_export",
		Channel:     channel,
		StartedAt:   c.startedAt(p, u),
		SizeBytes:   size,
		Status:      status,
		StorageKey:  c.key(u),
		ContentType: media.ContentType(u.Name),
		FileName:    u.Name,
		RequestID:   id,
	}
}

func (c Collector) pull(id string) (pull.Pull, bool) {
	if c.Pulls == nil {
		return pull.Pull{}, false
	}
	return c.Pulls.Get(id)
}

// channel is the one the request asked for. The file name is only read when this gateway
// did not order the pull — after a restart — and then only when it follows the standard.
func (c Collector) channel(p pull.Pull, u Upload) *int {
	if p.Channel > 0 {
		ch := p.Channel
		return &ch
	}
	_, ch := media.Classify(u.Name, p.Ident)
	return ch
}

// startedAt is the beginning of the window that was asked for, not the moment the file
// arrived: a clip pulled a day later belongs on the timeline where it was recorded.
func (c Collector) startedAt(p pull.Pull, u Upload) time.Time {
	if !p.From.IsZero() {
		return p.From.UTC()
	}
	return u.At.UTC()
}

// key is where the bytes go. A pull whose request this gateway remembers is filed under
// the camera, like everything else that device sent; one it does not — a file arriving
// after a restart — is filed under the request, which is the only name it has.
func (c Collector) key(u Upload) string {
	id := RequestID(u.Dir)
	p, ok := c.pull(id)
	who := p.Ident
	if !ok || who == "" {
		who = "sd/" + id
	}
	return media.Key(who, c.startedAt(p, u), u.Name)
}

// RequestID reads the platform's request out of the directory the camera uploaded into.
// The platform puts it there in the 0x9206, and a camera that ignored the path leaves
// nothing to read, which is a file with no request rather than a file lost.
func RequestID(dir string) string {
	for _, part := range strings.Split(path.Clean(dir), "/") {
		if part != "" && part != "." {
			return part
		}
	}
	return "unattributed"
}
