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
	ans, err := o.Devices.Do(ctx, r.PathValue("ident"), c)
	switch {
	case err == nil:
		write(w, http.StatusOK, ans)
	case errors.Is(err, device.ErrNotConnected):
		write(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "not_connected"})
	case errors.Is(err, device.ErrUnsupported):
		write(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "unsupported"})
	case errors.Is(err, device.ErrRefused):
		write(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "refused"})
	case errors.Is(err, device.ErrInvalid):
		write(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		write(w, http.StatusGatewayTimeout, map[string]string{"error": err.Error(), "code": "no_answer"})
	default:
		write(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
	}
}
