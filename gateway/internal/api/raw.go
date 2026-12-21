package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"time"
)

// n9mRaw sends one diagnostic N9M command and answers with the exact message written,
// the recorder's raw reply when one came, every other JSON message seen during the
// wait, and the path a matching capture is being written to.
func (o Options) n9mRaw(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Module    string          `json:"module"`
		Operation string          `json:"operation"`
		Parameter json.RawMessage `json:"parameter"`
		WaitMs    *int            `json:"wait_ms"`
		CaptureS  *int            `json:"capture_s"`
	}
	if !read(w, r, &in) {
		return
	}
	if !validN9MName(in.Module) {
		refuse(w, http.StatusBadRequest, refusal{
			Error: "module must be 1 to 40 characters of A-Z and 0-9", Code: CodeInvalid,
		})
		return
	}
	if !validN9MName(in.Operation) {
		refuse(w, http.StatusBadRequest, refusal{
			Error: "operation must be 1 to 40 characters of A-Z and 0-9", Code: CodeInvalid,
		})
		return
	}
	waitMs := 5000
	if in.WaitMs != nil {
		waitMs = *in.WaitMs
	}
	if waitMs < 0 || waitMs > 30000 {
		refuse(w, http.StatusBadRequest, refusal{
			Error: "wait_ms must be between 0 and 30000", Code: CodeInvalid,
		})
		return
	}
	captureS := 0
	if in.CaptureS != nil {
		captureS = *in.CaptureS
	}
	if captureS < 0 || captureS > 120 {
		refuse(w, http.StatusBadRequest, refusal{
			Error: "capture_s must be between 0 and 120", Code: CodeInvalid,
		})
		return
	}
	var parameter json.RawMessage
	if len(in.Parameter) > 0 {
		p := bytes.TrimSpace(in.Parameter)
		if string(p) != "null" {
			if len(p) == 0 || p[0] != '{' || !json.Valid(p) {
				refuse(w, http.StatusBadRequest, refusal{Error: "parameter must be a JSON object", Code: CodeInvalid})
				return
			}
			parameter = p
		}
	}
	ident := r.PathValue("ident")
	if o.N9MRaw == nil {
		refuse(w, http.StatusServiceUnavailable, refusal{
			Error: "no N9M listener in this process", Code: CodeUnavailable,
		})
		return
	}
	res, err := o.N9MRaw.Raw(r.Context(), ident, in.Module, in.Operation, parameter,
		time.Duration(waitMs)*time.Millisecond, time.Duration(captureS)*time.Second)
	if err != nil {
		n9mLiveFail(w, ident, err)
		return
	}
	answer := struct {
		Sent     json.RawMessage   `json:"sent"`
		Reply    json.RawMessage   `json:"reply"`
		Messages []json.RawMessage `json:"messages"`
		Capture  *string           `json:"capture"`
	}{Sent: json.RawMessage(res.Sent), Reply: res.Reply, Messages: res.Messages}
	if answer.Messages == nil {
		answer.Messages = []json.RawMessage{}
	}
	if res.Capture != "" {
		path := res.Capture
		answer.Capture = &path
	}
	write(w, http.StatusOK, answer)
}

func validN9MName(s string) bool {
	if len(s) == 0 || len(s) > 40 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) {
			return false
		}
	}
	return true
}
