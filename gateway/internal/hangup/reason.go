// Package hangup says why a device's socket ended.
package hangup

import (
	"errors"
	"io"
	"net"
	"syscall"
)

// Reason reads why a session's socket ended from the error the library closed it with.
// Its scanner turns EOF into nil, so nil is the device hanging up.
func Reason(err error) (reason, detail string) {
	var ne net.Error
	switch {
	case err == nil, errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF),
		errors.Is(err, syscall.ECONNRESET), errors.Is(err, syscall.ECONNABORTED), errors.Is(err, syscall.EPIPE):
		return "by_device", ""
	case errors.As(err, &ne) && ne.Timeout():
		return "idle_timeout", ""
	}
	return "error", err.Error()
}
