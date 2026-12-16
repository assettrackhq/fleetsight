// The camera-facing HTTP receiver: a vendor whose camera POSTs its alarm files instead of sending them over the 808 socket.
// Its own listener, because the control API is one bearer token and a camera has no token to give.
package upload

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/contract"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
)

// Publisher is the sink, narrowed to the one thing this needs from it.
type Publisher interface {
	Media(contract.Media)
}

// Options is everything the receiver needs; Store and Sink are the seams that keep the
// handlers testable without a shelf or a platform.
type Options struct {
	Store media.Store
	Sink  Publisher
	// Allows answers whether a device number may upload. The camera is given a URL and
	// no credential of any kind, so this list is the whole of what stands between the
	// store and anyone who finds the port.
	Allows func(ident string) bool
	// MaxBytes is the largest body accepted. A camera that has been saving clips for a
	// week will try to send the week.
	MaxBytes int64
	// Spools is how many uploads may hold a file on disk at once while they wait for the
	// callbackBody that names their device; past it such an upload is refused with 503.
	// Zero means one.
	Spools int
	// Meter counts each file against its camera. Nil counts nothing.
	Meter *meter.Meter
	Now   func() time.Time

	spools chan struct{}
}

// Handler is the receiver's routes. One per vendor: the body shapes have nothing in common
// beyond being multipart, so there is nothing to share but the listener and the allowlist.
func Handler(o Options) http.Handler {
	o.spools = make(chan struct{}, max(o.Spools, 1))
	mux := http.NewServeMux()
	mux.HandleFunc("POST /jimi", o.jimi)
	return mux
}

func (o Options) now() time.Time {
	if o.Now == nil {
		return time.Now().UTC()
	}
	return o.Now().UTC()
}

// store puts the file on the shelf and tells the platform about it. It is what every
// vendor handler ends in, and the only place that decides what an uploaded file is.
func (o Options) store(u File) (string, error) {
	at := u.At
	if at.IsZero() {
		at = o.now()
	}
	key := media.Key(u.Ident, at, u.Name)
	n, err := o.Store.PutStream(key, u.Body)
	o.Meter.Add(u.Ident, n)
	if err != nil {
		return "", err
	}
	if o.Sink == nil {
		return key, nil
	}
	o.Sink.Media(contract.Media{
		// The camera names its own files and will send the same one again when it did
		// not hear an answer, so the name is what makes the second delivery one row.
		Key:         u.Ident + ":" + u.Name,
		Ident:       u.Ident,
		Kind:        u.Kind,
		StartedAt:   at,
		SizeBytes:   n,
		Status:      "ready",
		StorageKey:  key,
		ContentType: media.ContentType(u.Name),
		FileName:    u.Name,
		RequestID:   u.RequestID,
	})
	return key, nil
}

// File is one upload, in the words the store and the contract use rather than any vendor's.
type File struct {
	Ident string
	Name  string
	Kind  string
	At    time.Time
	// RequestID is the vendor's own id for the order this file answers, where it sends
	// one. It is what ties a file to the command that asked for it.
	RequestID string
	Body      io.Reader
}

// mediaExtensions is what a camera is allowed to put on the shelf. A camera that has been
// talked into POSTing a .php is not going to find it served back, but a store is a store
// and the list costs nothing.
var mediaExtensions = map[string]bool{
	".jpg": true, ".jpeg": true, ".png": true, ".gif": true,
	".mp4": true, ".ts": true, ".avi": true, ".h264": true, ".h265": true,
	".aac": true, ".mp3": true, ".amr": true, ".wav": true, ".txt": true,
}

// safeName keeps the camera's own file name while making sure it names a file and not a
// path: the name reaches a key, and a key reaches a directory.
func safeName(name string) (string, bool) {
	name = path.Base(strings.ReplaceAll(strings.TrimSpace(name), "\\", "/"))
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\x00") {
		return "", false
	}
	if !mediaExtensions[strings.ToLower(path.Ext(name))] {
		return "", false
	}
	return name, true
}

// answer is the shape every vendor here replies in: a code the camera reads, a message a
// person reads, and whatever the one asking is owed.
func answer(w http.ResponseWriter, status, code int, message, data string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"code": code, "message": message, "data": data})
}

func refuse(w http.ResponseWriter, status int, message string, args ...any) {
	slog.Warn("upload refused", append([]any{slog.String("why", message)}, args...)...)
	answer(w, status, 1, message, "")
}
