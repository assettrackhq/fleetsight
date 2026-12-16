package api

import (
	"context"
	"errors"
	"net/http"
	"os"

	"github.com/assettrackhq/fleetsight/gateway/internal/ingest"
)

// Code says why the gateway said no, in a word the platform branches on; the sentence in
// Error is for a person and may change. The list is closed: testdata/error-codes.json holds
// it, the platform's contract test reads that file, and a code added here without it fails
// TestEveryCodeIsInTheFixture.
type Code string

const (
	CodeInvalid      Code = "invalid"       // the request is wrong; sending it again will not help
	CodeUnauthorized Code = "unauthorized"  // the bearer token is missing or wrong
	CodeNotConnected Code = "not_connected" // the camera has no session to this gateway
	CodeNoAnswer     Code = "no_answer"     // the order went out and nothing came back in time
	CodeRefused      Code = "refused"       // the camera heard the order and declined it
	CodeUnsupported  Code = "unsupported"   // the camera's protocol has no such order
	CodeBusy         Code = "busy"          // something already running on the camera excludes this
	CodeNotFound     Code = "not_found"     // the camera answered and had nothing for it
	CodeUnavailable  Code = "unavailable"   // this gateway runs without the part the request needs
	CodeFailed       Code = "failed"        // anything else between the gateway and the camera
)

// codes is every Code, in the order the fixture lists them.
var codes = []Code{
	CodeInvalid, CodeUnauthorized, CodeNotConnected, CodeNoAnswer, CodeRefused,
	CodeUnsupported, CodeBusy, CodeNotFound, CodeUnavailable, CodeFailed,
}

// refusal is the body of every answer that is not a success.
type refusal struct {
	Error   string   `json:"error"`
	Code    Code     `json:"code"`
	Ident   string   `json:"ident,omitempty"`
	Allowed []string `json:"allowed,omitempty"`
}

func refuse(w http.ResponseWriter, status int, r refusal) {
	write(w, status, r)
}

// fail answers for an order that got no good answer from the camera. A camera that is not
// connected is the normal case, not a gateway fault, and silence is told apart from a link
// that broke so the platform knows whether the order is worth sending again.
func fail(w http.ResponseWriter, ident string, err error) {
	switch {
	case errors.Is(err, ingest.ErrNotConnected):
		refuse(w, http.StatusConflict, refusal{Error: err.Error(), Code: CodeNotConnected, Ident: ident})
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, os.ErrDeadlineExceeded),
		errors.Is(err, context.Canceled):
		refuse(w, http.StatusGatewayTimeout, refusal{Error: err.Error(), Code: CodeNoAnswer, Ident: ident})
	default:
		refuse(w, http.StatusBadGateway, refusal{Error: err.Error(), Code: CodeFailed, Ident: ident})
	}
}
