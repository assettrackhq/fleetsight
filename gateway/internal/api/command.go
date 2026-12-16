package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/assettrackhq/fleetsight/gateway/internal/device"
)

func (o Options) command(w http.ResponseWriter, r *http.Request) {
	var c device.Command
	if !read(w, r, &c) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), commandWait)
	defer cancel()
	ident := r.PathValue("ident")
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
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		refuse(w, http.StatusGatewayTimeout, refusal{Error: err.Error(), Code: CodeNoAnswer, Ident: ident})
	default:
		refuse(w, http.StatusBadGateway, refusal{Error: err.Error(), Code: CodeFailed, Ident: ident})
	}
}
