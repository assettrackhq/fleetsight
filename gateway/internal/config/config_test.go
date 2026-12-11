// The per-profile settings: what a keyed list parses to, and that the older bus names still land.
package config

import (
	"reflect"
	"strings"
	"testing"
)

func TestAKeyedListIsReadPerProfile(t *testing.T) {
	t.Setenv("FS_PROFILE_IDENTS", " jimi = 358001 , 358002 ; streamax-bus=2080229926 ")
	want := map[string][]string{
		"jimi":         {"358001", "358002"},
		"streamax-bus": {"2080229926"},
	}
	if got := pairsList("FS_PROFILE_IDENTS"); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

// Half a setting is a typo, and a typo that parses to a profile with no cameras or a camera
// under no profile is worse than one that parses to nothing.
func TestHalfASettingIsDropped(t *testing.T) {
	t.Setenv("FS_PROFILE_FILE", "jimi=/etc/jimi.txt;;=/etc/orphan.txt;nofile=")
	want := map[string]string{"jimi": "/etc/jimi.txt"}
	if got := pairs("FS_PROFILE_FILE"); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestTheOlderBusNamesStillLand(t *testing.T) {
	t.Setenv("FS_WEBHOOK_URL", "http://platform.invalid/v1/gateway")
	t.Setenv("FS_BUS_IDENTS", "2080229926")
	t.Setenv("FS_BUS_FILE", "/srv/buses.txt")
	c, err := Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if got := c.ProfileIdents["streamax-bus"]; !reflect.DeepEqual(got, []string{"2080229926"}) {
		t.Fatalf("idents: %+v", c.ProfileIdents)
	}
	if c.ProfileFiles["streamax-bus"] != "/srv/buses.txt" {
		t.Fatalf("files: %+v", c.ProfileFiles)
	}
}

// Both names set is a deployment mid-migration, and the new name is the one it is moving to.
func TestTheProfilesOwnNamesWin(t *testing.T) {
	t.Setenv("FS_WEBHOOK_URL", "http://platform.invalid/v1/gateway")
	t.Setenv("FS_BUS_IDENTS", "111")
	t.Setenv("FS_PROFILE_IDENTS", "streamax-bus=222")
	c, err := Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if got := c.ProfileIdents["streamax-bus"]; !reflect.DeepEqual(got, []string{"222"}) {
		t.Fatalf("idents: %+v", c.ProfileIdents)
	}
}

func TestASettingThatCannotBeReadIsAnErrorNamingIt(t *testing.T) {
	cases := map[string]string{
		"FS_QUEUE_SIZE":           "lots",
		"FS_ATTACH_PORT":          "98809",
		"FS_FTP_PUBLIC_PORT":      "0",
		"FS_MEDIA_TCP_PORT":       "-1",
		"FS_MEDIA_UDP_PORT":       "70000",
		"FS_FTP_PASSIVE_FROM":     "x",
		"FS_SPOOL_MAX_MB":         "-5",
		"FS_LIVE_SEGMENT_SECONDS": "1s",
	}
	for key, value := range cases {
		t.Run(key, func(t *testing.T) {
			t.Setenv("FS_WEBHOOK_URL", "http://platform.invalid/v1/gateway")
			t.Setenv(key, value)
			_, err := Load()
			if err == nil || !strings.Contains(err.Error(), key) {
				t.Fatalf("%s=%q: want an error naming the variable, got %v", key, value, err)
			}
		})
	}
}

func TestThePassiveRangeIsBothEndsInOrder(t *testing.T) {
	t.Setenv("FS_WEBHOOK_URL", "http://platform.invalid/v1/gateway")
	for name, set := range map[string][2]string{
		"only from": {"50000", ""},
		"only to":   {"", "50010"},
		"reversed":  {"50010", "50000"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("FS_FTP_PASSIVE_FROM", set[0])
			t.Setenv("FS_FTP_PASSIVE_TO", set[1])
			if _, err := Load(); err == nil || !strings.Contains(err.Error(), "FS_FTP_PASSIVE") {
				t.Fatalf("want an error about the passive range, got %v", err)
			}
		})
	}

	t.Setenv("FS_FTP_PASSIVE_FROM", "50000")
	t.Setenv("FS_FTP_PASSIVE_TO", "50010")
	c, err := Load()
	if err != nil || c.FTPPassiveFrom != 50000 || c.FTPPassiveTo != 50010 {
		t.Fatalf("a good range: %+v, %v", c, err)
	}
}

func TestEveryBadSettingIsReportedAtOnce(t *testing.T) {
	t.Setenv("FS_WEBHOOK_URL", "http://platform.invalid/v1/gateway")
	t.Setenv("FS_ATTACH_PORT", "x")
	t.Setenv("FS_BATCH_MAX", "y")
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "FS_ATTACH_PORT") || !strings.Contains(err.Error(), "FS_BATCH_MAX") {
		t.Fatalf("want both named, got %v", err)
	}
}

func TestHTTPTimeoutsAreSetAndMustBePositive(t *testing.T) {
	t.Setenv("FS_WEBHOOK_URL", "http://platform.invalid/v1/gateway")
	c, err := Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if c.UploadReadTimeout <= 0 || c.APIReadTimeout <= 0 || c.APIWriteTimeout <= 0 || c.HTTPIdleTimeout <= 0 {
		t.Fatalf("a listener would run without a timeout: %+v", c)
	}
	t.Setenv("FS_API_READ_TIMEOUT_SECONDS", "0")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "FS_API_READ_TIMEOUT_SECONDS") {
		t.Fatalf("a zero timeout was accepted: %v", err)
	}
}

func TestTheConnectionLimitsHaveDefaultsAndRefuseNonsense(t *testing.T) {
	t.Setenv("FS_WEBHOOK_URL", "http://platform.invalid/v1/gateway")
	c, err := Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if c.MaxConns <= 0 || c.MaxConnsPerIP <= 0 || c.PreAuthTimeout <= 0 {
		t.Fatalf("the defaults leave the camera port unbounded: %+v", c)
	}
	t.Setenv("FS_MAX_CONNS_PER_IP", "-1")
	t.Setenv("FS_PREAUTH_TIMEOUT_SECONDS", "0")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "FS_MAX_CONNS_PER_IP") ||
		!strings.Contains(err.Error(), "FS_PREAUTH_TIMEOUT_SECONDS") {
		t.Fatalf("a negative cap and a zero timeout were accepted: %v", err)
	}
}
