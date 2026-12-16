// Jimi IoT's file callback: the camera POSTs the alarm's photo or clip as multipart, with a JSON part beside the file.
// The shape is read from Traccar; the codes this answers with are a guess and marked as one.
package upload

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
)

// jimiBody is the camera's callbackBody part. Field for field what Traccar's photo decoder
// reads, which is the only open reading of it; a field this does not name is ignored.
type jimiBody struct {
	IMEI string `json:"imei"`
	// AlarmTime is Unix seconds. Taken as the moment of the file, because the camera
	// uploads some time after the alarm and the gateway's own clock would file a clip
	// from a reconnecting camera under the wrong day.
	AlarmTime int64  `json:"alarmTime"`
	MimeType  string `json:"mimeType"`
	// InstructionID is the order this file answers, where the platform asked for it.
	InstructionID string `json:"instructionId"`
}

// jimi takes one file, reading the multipart as it arrives. The device is checked as soon as
// callbackBody is read, so a camera that sends it first, as Traccar's reading has it, streams
// its file straight to the store and a sender no list names stores nothing. Nothing confirms
// that order, so a file that comes first is spooled to a temporary file until callbackBody
// names its device; Options.Spools caps how many such spools are open at once, because a
// spool is disk written for a sender that has not been checked yet.
func (o Options) jimi(w http.ResponseWriter, r *http.Request) {
	if o.Files.Store == nil {
		refuse(w, http.StatusServiceUnavailable, "no media store configured")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, o.MaxBytes)
	parts, err := r.MultipartReader()
	if err != nil {
		refuse(w, http.StatusBadRequest, "body is not the multipart this expects")
		return
	}

	var (
		body   *jimiBody
		name   string
		spool  *os.File
		stored string
	)
	defer func() {
		if spool != nil {
			_ = spool.Close()
			_ = os.Remove(spool.Name())
			<-o.spools
		}
	}()
	for {
		part, err := parts.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			refuseRead(w, err)
			return
		}
		switch part.FormName() {
		case "callbackBody":
			if body != nil {
				refuse(w, http.StatusBadRequest, "two callbackBody parts")
				return
			}
			b, status, why := o.readBody(part)
			if b == nil {
				refuse(w, status, why)
				return
			}
			body = b
		case "file":
			if name != "" {
				refuse(w, http.StatusBadRequest, "two file parts")
				return
			}
			var ok bool
			if name, ok = safeName(part.FileName()); !ok {
				refuse(w, http.StatusBadRequest, "file name is not a media file")
				return
			}
			if body != nil {
				if stored, err = o.storeJimi(*body, name, part); err != nil {
					refuseStore(w, err, body.IMEI)
					return
				}
				continue
			}
			select {
			case o.spools <- struct{}{}:
			default:
				refuse(w, http.StatusServiceUnavailable, "too many uploads waiting for their callbackBody")
				return
			}
			if spool, err = os.CreateTemp("", "jimi-*"); err != nil {
				<-o.spools
				spool = nil
				refuse(w, http.StatusInternalServerError, "could not hold the file")
				return
			}
			// ReadFrom would hide which side failed: a full disk is ours, a broken body the camera's.
			if _, err := io.Copy(spool, part); err != nil {
				if _, local := errors.AsType[*os.PathError](err); local {
					refuse(w, http.StatusInternalServerError, "could not hold the file")
					return
				}
				refuseRead(w, err)
				return
			}
		}
	}
	if body == nil {
		refuse(w, http.StatusBadRequest, "no callbackBody part")
		return
	}
	if name == "" {
		refuse(w, http.StatusBadRequest, "no file part", "ident", body.IMEI)
		return
	}
	if spool != nil {
		if _, err := spool.Seek(0, io.SeekStart); err != nil {
			refuse(w, http.StatusInternalServerError, "could not read the held file", "ident", body.IMEI)
			return
		}
		if stored, err = o.storeJimi(*body, name, spool); err != nil {
			refuseStore(w, err, body.IMEI)
			return
		}
	}
	// 0 for taken is Traccar's reading of what the camera wants to hear, and the only one
	// there is; no JC capture confirms it, and a camera that disagrees will keep sending
	// the same file. If that is what a deployment sees, this is the first line to doubt.
	answer(w, http.StatusOK, 0, "ok", stored)
}

// bodyMax bounds callbackBody, a handful of JSON fields.
const bodyMax = 64 << 10

// readBody reads and checks callbackBody. It answers nil with the status and the reason
// when the body is unreadable or names a device that may not upload.
func (o Options) readBody(part io.Reader) (*jimiBody, int, string) {
	raw, err := io.ReadAll(io.LimitReader(part, bodyMax+1))
	if err != nil || len(raw) > bodyMax {
		return nil, http.StatusBadRequest, "callbackBody is unreadable"
	}
	var b jimiBody
	if err := json.Unmarshal(raw, &b); err != nil {
		return nil, http.StatusBadRequest, "callbackBody is not JSON"
	}
	b.IMEI = strings.TrimSpace(b.IMEI)
	switch {
	case b.IMEI == "":
		return nil, http.StatusBadRequest, "callbackBody names no imei"
	case !plainIdent(b.IMEI):
		return nil, http.StatusBadRequest, "imei is not a device number"
	case o.Allows != nil && !o.Allows(b.IMEI):
		// Not found rather than forbidden: a port with no credential should not tell
		// whoever is scanning it which device numbers are real.
		slog.Warn("upload refused", slog.String("why", "unknown device"), slog.String("ident", b.IMEI))
		return nil, http.StatusNotFound, "unknown device"
	}
	return &b, 0, ""
}

func (o Options) storeJimi(b jimiBody, name string, r io.Reader) (string, error) {
	var at time.Time
	if b.AlarmTime > 0 {
		at = time.Unix(b.AlarmTime, 0).UTC()
	}
	return o.store(File{
		Ident:     b.IMEI,
		Name:      name,
		Kind:      jimiKind(b.MimeType, name),
		At:        at,
		RequestID: strings.TrimSpace(b.InstructionID),
		Body:      r,
	})
}

// refuseRead answers a body that could not be read: too large, or broken off.
func refuseRead(w http.ResponseWriter, err error) {
	if tooBig := new(http.MaxBytesError); errors.As(err, &tooBig) {
		refuse(w, http.StatusRequestEntityTooLarge, "body is over the size limit")
		return
	}
	refuse(w, http.StatusBadRequest, "body is not the multipart this expects")
}

func refuseStore(w http.ResponseWriter, err error, ident string) {
	if tooBig := new(http.MaxBytesError); errors.As(err, &tooBig) {
		refuse(w, http.StatusRequestEntityTooLarge, "body is over the size limit", "ident", ident)
		return
	}
	if errors.Is(err, io.ErrUnexpectedEOF) {
		refuse(w, http.StatusBadRequest, "body ended inside the file", "ident", ident)
		return
	}
	refuse(w, http.StatusInternalServerError, "could not store the file", "ident", ident)
}

// plainIdent keeps an imei off the filesystem's vocabulary: it becomes a directory in the
// store, and what the camera sends is not checked against anything before this.
func plainIdent(ident string) bool {
	return ident != "." && ident != ".." && !strings.ContainsAny(ident, "/\\\x00")
}

// jimiKind is what the file is to the product. The camera's own mimeType decides, because
// the file name is the camera's and says nothing dependable; the extension is the fallback
// for a camera that sends no type at all.
func jimiKind(mime, name string) string {
	switch {
	case strings.HasPrefix(strings.ToLower(mime), "video/"):
		return "event_clip"
	case strings.HasPrefix(strings.ToLower(mime), "image/"):
		return "snapshot"
	}
	switch strings.ToLower(path.Ext(name)) {
	case ".mp4", ".ts", ".avi", ".h264", ".h265":
		return "event_clip"
	}
	return "snapshot"
}
