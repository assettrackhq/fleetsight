// Package device is the neutral command and answer every protocol listener shares.
package device

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
)

// Command is a neutral order for a device. Its JSON shape is the control API's body.
type Command struct {
	Name       string          `json:"name"`
	Properties json.RawMessage `json:"properties,omitempty"`
}

type Output struct {
	Index int  `json:"index"`
	On    bool `json:"on"`
} // output.set

type Keys struct {
	Keys []string `json:"keys"`
} // config.get

type Values struct {
	Values map[string]string `json:"values"`
} // config.set

type Text struct {
	Text string `json:"text"`
} // custom

type Answer struct {
	Text  string `json:"text"` // what the device said back, as it said it
	RttMs int    `json:"rttMs"`
}

var (
	ErrNotConnected = errors.New("device: not connected")
	ErrUnsupported  = errors.New("device: this device does not take that command")
	// ErrRefused is the device having heard the command and said no.
	ErrRefused = errors.New("device: refused")
	// ErrInvalid marks properties a command cannot read or a value outside its range.
	ErrInvalid = errors.New("device: invalid command properties")
)

// Commander is one listener: it answers ErrNotConnected for an ident it does not hold.
type Commander interface {
	Do(ctx context.Context, ident string, c Command) (Answer, error)
}

// Router asks each listener in turn; the first that holds the ident answers.
type Router []Commander

func (r Router) Do(ctx context.Context, ident string, c Command) (Answer, error) {
	for _, cmdr := range r {
		if cmdr == nil {
			continue
		}
		ans, err := cmdr.Do(ctx, ident, c)
		if errors.Is(err, ErrNotConnected) {
			continue
		}
		return ans, err
	}
	return Answer{}, ErrNotConnected
}

// Decode unmarshals Properties into v. An empty Properties leaves v zero.
func (c Command) Decode(v any) error {
	if len(c.Properties) == 0 {
		return nil
	}
	if err := json.Unmarshal(c.Properties, v); err != nil {
		return fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	return nil
}
