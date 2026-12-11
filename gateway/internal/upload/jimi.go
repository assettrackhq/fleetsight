// Jimi IoT's file callback: the camera POSTs the alarm's photo or clip as multipart, with a JSON part beside the file.
// The shape is read from Traccar; the codes this answers with are a guess and marked as one.
package upload

import (
	"encoding/json"
	"net/http"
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

// jimi takes one file. The whole body is read before anything is stored, because nothing
// confirms that the camera sends callbackBody before file, and a receiver that depends on
// the order would store files from a camera that sends them the other way under no device
// at all. The cost is one temporary write per clip, which the store already does anyway.
func (o Options) jimi(w http.ResponseWriter, r *http.Request) {
	if o.Store == nil {
		refuse(w, http.StatusServiceUnavailable, "no media store configured")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, o.MaxBytes)
	if err := r.ParseMultipartForm(o.MemBytes); err != nil {
		refuse(w, http.StatusBadRequest, "body is not the multipart this expects")
		return
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()

	var body jimiBody
	if err := json.Unmarshal([]byte(r.FormValue("callbackBody")), &body); err != nil {
		refuse(w, http.StatusBadRequest, "callbackBody is not JSON")
		return
	}
	ident := strings.TrimSpace(body.IMEI)
	if ident == "" {
		refuse(w, http.StatusBadRequest, "callbackBody names no imei")
		return
	}
	if !plainIdent(ident) {
		refuse(w, http.StatusBadRequest, "imei is not a device number")
		return
	}
	if o.Allows != nil && !o.Allows(ident) {
		// Not found rather than forbidden: a port with no credential should not tell
		// whoever is scanning it which device numbers are real.
		refuse(w, http.StatusNotFound, "unknown device", "ident", ident)
		return
	}

	f, h, err := r.FormFile("file")
	if err != nil {
		refuse(w, http.StatusBadRequest, "no file part", "ident", ident)
		return
	}
	defer func() { _ = f.Close() }()
	name, ok := safeName(h.Filename)
	if !ok {
		refuse(w, http.StatusBadRequest, "file name is not a media file", "ident", ident)
		return
	}

	var at time.Time
	if body.AlarmTime > 0 {
		at = time.Unix(body.AlarmTime, 0).UTC()
	}
	key, err := o.store(File{
		Ident:     ident,
		Name:      name,
		Kind:      jimiKind(body.MimeType, name),
		At:        at,
		RequestID: strings.TrimSpace(body.InstructionID),
		Body:      f,
	})
	if err != nil {
		refuse(w, http.StatusInternalServerError, "could not store the file", "ident", ident)
		return
	}
	// 0 for taken is Traccar's reading of what the camera wants to hear, and the only one
	// there is; no JC capture confirms it, and a camera that disagrees will keep sending
	// the same file. If that is what a deployment sees, this is the first line to doubt.
	answer(w, http.StatusOK, 0, "ok", key)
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
