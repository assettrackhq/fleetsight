package teltonika

import (
	"fmt"
	"sort"
	"strings"

	"github.com/assettrackhq/fleetsight/gateway/internal/device"
)

// codec12 turns a neutral command into the text a Codec 12 command carries.
func codec12(c device.Command) (string, error) {
	switch c.Name {
	case "output.set":
		var out device.Output
		if err := c.Decode(&out); err != nil {
			return "", err
		}
		if out.Index < 1 || out.Index > 4 {
			return "", fmt.Errorf("%w: output index %d is outside 1..4", device.ErrInvalid, out.Index)
		}
		mask := make([]byte, out.Index)
		for i := range mask {
			mask[i] = '?'
		}
		if out.On {
			mask[out.Index-1] = '1'
		} else {
			mask[out.Index-1] = '0'
		}
		return "setdigout " + string(mask), nil

	case "config.get":
		var k device.Keys
		if err := c.Decode(&k); err != nil {
			return "", err
		}
		if len(k.Keys) == 0 {
			return "", fmt.Errorf("%w: config.get needs at least one key", device.ErrInvalid)
		}
		for _, key := range k.Keys {
			if err := checkKey(key); err != nil {
				return "", err
			}
		}
		return "getparam " + strings.Join(k.Keys, ";"), nil

	case "config.set":
		var v device.Values
		if err := c.Decode(&v); err != nil {
			return "", err
		}
		if len(v.Values) == 0 {
			return "", fmt.Errorf("%w: config.set needs at least one value", device.ErrInvalid)
		}
		keys := make([]string, 0, len(v.Values))
		for key := range v.Values {
			if err := checkKey(key); err != nil {
				return "", err
			}
			keys = append(keys, key)
		}
		sort.Strings(keys)
		pairs := make([]string, 0, len(keys))
		for _, key := range keys {
			pairs = append(pairs, key+":"+v.Values[key])
		}
		return "setparam " + strings.Join(pairs, ";"), nil

	case "reboot":
		return "cpureset", nil

	case "position.request":
		return "getgps", nil

	case "custom":
		var t device.Text
		if err := c.Decode(&t); err != nil {
			return "", err
		}
		if t.Text == "" {
			return "", fmt.Errorf("%w: custom needs text", device.ErrInvalid)
		}
		return t.Text, nil
	}
	return "", device.ErrUnsupported
}

func checkKey(key string) error {
	if key == "" {
		return fmt.Errorf("%w: empty parameter key", device.ErrInvalid)
	}
	for _, r := range key {
		if r < '0' || r > '9' {
			return fmt.Errorf("%w: parameter key %q is not decimal digits", device.ErrInvalid, key)
		}
	}
	return nil
}
