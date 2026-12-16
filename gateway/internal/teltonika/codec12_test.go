package teltonika

import (
	"errors"
	"testing"

	"github.com/assettrackhq/fleetsight/gateway/internal/device"
)

func TestCodec12WritesTheTextForEachCommand(t *testing.T) {
	tests := []struct {
		name string
		cmd  device.Command
		want string
		err  error
	}{
		{name: "output on index 2", cmd: device.Command{Name: "output.set", Properties: []byte(`{"index":2,"on":true}`)}, want: "setdigout ?1"},
		{name: "output off index 1", cmd: device.Command{Name: "output.set", Properties: []byte(`{"index":1,"on":false}`)}, want: "setdigout 0"},
		{name: "output index 0", cmd: device.Command{Name: "output.set", Properties: []byte(`{"index":0,"on":true}`)}, err: device.ErrInvalid},
		{name: "output index 5", cmd: device.Command{Name: "output.set", Properties: []byte(`{"index":5,"on":true}`)}, err: device.ErrInvalid},
		{name: "config get", cmd: device.Command{Name: "config.get", Properties: []byte(`{"keys":["1001","1002"]}`)}, want: "getparam 1001;1002"},
		{name: "config get non digit", cmd: device.Command{Name: "config.get", Properties: []byte(`{"keys":["10a"]}`)}, err: device.ErrInvalid},
		{name: "config set sorts keys", cmd: device.Command{Name: "config.set", Properties: []byte(`{"values":{"1002":"5","1001":"abc"}}`)}, want: "setparam 1001:abc;1002:5"},
		{name: "config set non digit", cmd: device.Command{Name: "config.set", Properties: []byte(`{"values":{"x":"5"}}`)}, err: device.ErrInvalid},
		{name: "reboot", cmd: device.Command{Name: "reboot"}, want: "cpureset"},
		{name: "position request", cmd: device.Command{Name: "position.request"}, want: "getgps"},
		{name: "custom", cmd: device.Command{Name: "custom", Properties: []byte(`{"text":"getver"}`)}, want: "getver"},
		{name: "custom empty", cmd: device.Command{Name: "custom", Properties: []byte(`{"text":""}`)}, err: device.ErrInvalid},
		{name: "unknown", cmd: device.Command{Name: "dance"}, err: device.ErrUnsupported},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := codec12(tt.cmd)
			if tt.err != nil {
				if !errors.Is(err, tt.err) {
					t.Fatalf("codec12(%+v) = %q, %v; want error %v", tt.cmd, got, err, tt.err)
				}
				return
			}
			if err != nil {
				t.Fatalf("codec12(%+v): %v", tt.cmd, err)
			}
			if got != tt.want {
				t.Fatalf("codec12(%+v) = %q, want %q", tt.cmd, got, tt.want)
			}
		})
	}
}
