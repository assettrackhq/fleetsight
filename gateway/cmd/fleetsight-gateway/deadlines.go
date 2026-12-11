package main

import (
	"log/slog"
	"net/http"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/config"
)

// headerTimeout bounds how long a client may take to send its request line and headers.
const headerTimeout = 10 * time.Second

// replyWait is what the upload handler gets after the body has arrived to store it and answer.
const replyWait = 30 * time.Second

func newAPIServer(cfg config.Config, h http.Handler) *http.Server {
	return &http.Server{
		Addr: cfg.APIAddr, Handler: h,
		ReadHeaderTimeout: headerTimeout,
		ReadTimeout:       cfg.APIReadTimeout,
		WriteTimeout:      cfg.APIWriteTimeout,
		IdleTimeout:       cfg.HTTPIdleTimeout,
	}
}

// The upload server has no ReadTimeout or WriteTimeout of its own: both are measured from the
// headers for the whole connection, so one value would either cut a large upload on a slow
// link or leave a stalled one open. withDeadlines sets them per request instead.
func newUploadServer(cfg config.Config, h http.Handler) *http.Server {
	return &http.Server{
		Addr:              cfg.UploadAddr,
		Handler:           withDeadlines(cfg.UploadReadTimeout, replyWait, h),
		ReadHeaderTimeout: headerTimeout,
		IdleTimeout:       cfg.HTTPIdleTimeout,
	}
}

// withDeadlines gives each request its own read and write deadline, counted from the moment
// the handler starts. The deadline is absolute: a body that keeps arriving does not extend
// it, so read has to be sized for the largest body on the slowest link worth serving. What it
// does that a server-wide ReadTimeout cannot is let that be long for uploads without giving
// the same time to every other request on the listener; a stalled body is still cut at read.
func withDeadlines(read, write time.Duration, h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rc := http.NewResponseController(w)
		now := time.Now()
		if err := rc.SetReadDeadline(now.Add(read)); err != nil {
			slog.Warn("read deadline not set", slog.Any("err", err))
		}
		if err := rc.SetWriteDeadline(now.Add(read + write)); err != nil {
			slog.Warn("write deadline not set", slog.Any("err", err))
		}
		h.ServeHTTP(w, r)
	})
}
