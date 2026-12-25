package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/assettrackhq/routly/gateway/internal/device"
)

func (o Options) command(w http.ResponseWriter, r *http.Request) {
	var c device.Command
	if !read(w, r, &c) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), o.CommandWait)
	defer cancel()
	ident := r.PathValue("ident")
	// The stored driver text kind uses the fitted urgent 0x8300 transport, not a custom alias.
	if c.Name == "device.message" {
		var text device.Text
		if err := c.Decode(&text); err != nil || text.Text == "" {
			refuse(w, http.StatusBadRequest, refusal{Error: "text is required", Code: CodeInvalid})
			return
		}
		body, _ := json.Marshal(map[string]any{
			"text": text.Text, "urgent": true, "display": false, "speak": false,
		})
		r.Body = io.NopCloser(bytes.NewReader(body))
		o.message(w, r)
		return
	}
	ans, err := o.Devices.Do(ctx, ident, c)
	switch {
	case err == nil:
		write(w, http.StatusOK, ans)
	case errors.Is(err, device.ErrNotConnected):
		refuse(w, http.StatusConflict, refusal{Error: err.Error(), Code: CodeNotConnected, Ident: ident})
	case errors.Is(err, device.ErrUnsupported):
		refuse(w, http.StatusConflict, refusal{Error: err.Error(), Code: CodeUnsupported, Ident: ident})
	case errors.Is(err, device.ErrRefused):
		refuse(w, http.StatusConflict, refusal{Error: err.Error(), Code: CodeRefused, Ident: ident})
	case errors.Is(err, device.ErrInvalid):
		refuse(w, http.StatusBadRequest, refusal{Error: err.Error(), Code: CodeInvalid, Ident: ident})
	default:
		fail(w, ident, err)
	}
}
