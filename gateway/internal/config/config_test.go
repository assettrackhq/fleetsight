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

func TestEachListenerGetsItsOwnProfiles(t *testing.T) {
	platform(t)
	t.Setenv("FS_PROFILE_IDENTS", "jimi=111;fmc=222")
	t.Setenv("FS_PROFILE_FILE", "fmc=/srv/fmc.txt")
	c, err := Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	idents, files := c.ProfilesFor(func(name string) bool { return name == "fmc" })
	if !reflect.DeepEqual(idents, map[string][]string{"fmc": {"222"}}) || !reflect.DeepEqual(files, map[string]string{"fmc": "/srv/fmc.txt"}) {
		t.Fatalf("idents %+v, files %+v", idents, files)
	}
	if _, ok := c.ProfileIdents["jimi"]; !ok {
		t.Fatalf("the split took from the config: %+v", c.ProfileIdents)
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
		"FS_UPLOAD_SPOOLS":        "two",
		"FS_LIVE_SEGMENT_SECONDS": "1s",
	}
	for key, value := range cases {
		t.Run(key, func(t *testing.T) {
			platform(t)
			t.Setenv(key, value)
			_, err := Load()
			if err == nil || !strings.Contains(err.Error(), key) {
				t.Fatalf("%s=%q: want an error naming the variable, got %v", key, value, err)
			}
		})
	}
}

func TestThePassiveRangeIsBothEndsInOrder(t *testing.T) {
	platform(t)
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
	platform(t)
	t.Setenv("FS_ATTACH_PORT", "x")
	t.Setenv("FS_BATCH_MAX", "y")
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "FS_ATTACH_PORT") || !strings.Contains(err.Error(), "FS_BATCH_MAX") {
		t.Fatalf("want both named, got %v", err)
	}
}

func TestHTTPTimeoutsAreSetAndMustBePositive(t *testing.T) {
	platform(t)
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
	platform(t)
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

// platform sets what every start needs, so a test names only the setting it is about.
func platform(t *testing.T) {
	t.Helper()
	t.Setenv("FS_INGEST_URL", "http://platform.invalid/v1/ingest")
	t.Setenv("FS_INGEST_SECRET", "secret")
	t.Setenv("FS_GATEWAY_TOKEN", "token")
	t.Setenv("FS_INGEST_UNSIGNED", "")
}

func TestTheGatewayDoesNotStartOpen(t *testing.T) {
	for _, c := range []struct{ unset, says string }{
		{"FS_INGEST_URL", "FS_INGEST_URL is required"},
		{"FS_INGEST_SECRET", "FS_INGEST_SECRET is required"},
		{"FS_GATEWAY_TOKEN", "FS_GATEWAY_TOKEN is required"},
	} {
		t.Run(c.unset, func(t *testing.T) {
			platform(t)
			t.Setenv(c.unset, "")
			if _, err := Load(); err == nil || !strings.Contains(err.Error(), c.says) {
				t.Fatalf("started with %s unset: %v", c.unset, err)
			}
		})
	}
}

func TestAnEnabledFTPListenerNeedsAPassword(t *testing.T) {
	platform(t)
	t.Setenv("FS_FTP_PUBLIC_HOST", "")
	t.Setenv("FS_FTP_PASS", "")
	if _, err := Load(); err != nil {
		t.Fatalf("the FTP listener is off, so a missing password is not an error: %v", err)
	}
	t.Setenv("FS_FTP_PUBLIC_HOST", "ftp.example")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "FS_FTP_PASS") {
		t.Fatalf("started with the FTP listener and no password: %v", err)
	}
	t.Setenv("FS_FTP_PASS", "secret")
	c, err := Load()
	if err != nil || c.FTPPublicHost != "ftp.example" || c.FTPPass != "secret" {
		t.Fatalf("a configured FTP listener did not load: %+v, %v", c, err)
	}
}

func TestUploadSpoolsMustBePositive(t *testing.T) {
	platform(t)
	t.Setenv("FS_UPLOAD_SPOOLS", "7")
	if c, err := Load(); err != nil || c.UploadSpools != 7 {
		t.Fatalf("a positive spool count was not kept: %+v, %v", c, err)
	}
	for _, value := range []string{"0", "-1"} {
		t.Run(value, func(t *testing.T) {
			platform(t)
			t.Setenv("FS_UPLOAD_SPOOLS", value)
			if _, err := Load(); err == nil || !strings.Contains(err.Error(), "FS_UPLOAD_SPOOLS") {
				t.Fatalf("FS_UPLOAD_SPOOLS=%s started: %v", value, err)
			}
		})
	}
}

// A laptop runs the server with FS_INGEST_UNSIGNED=yes, and the same word lets the gateway match.
func TestALaptopSaysUnsignedOutLoud(t *testing.T) {
	platform(t)
	t.Setenv("FS_INGEST_SECRET", "")
	t.Setenv("FS_INGEST_UNSIGNED", "true")
	if _, err := Load(); err == nil {
		t.Fatal("FS_INGEST_UNSIGNED=true started unsigned: only yes does")
	}
	t.Setenv("FS_INGEST_UNSIGNED", "yes")
	if _, err := Load(); err != nil {
		t.Fatalf("load: %v", err)
	}
}

func TestAZeroLimitIsRefusedNotTakenAsNone(t *testing.T) {
	platform(t)
	t.Setenv("FS_FTP_MAX_MB", "0")
	t.Setenv("FS_COMMAND_WAIT_SECONDS", "0")
	t.Setenv("FS_UPLOAD_MAX_MB", "0")
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "FS_UPLOAD_MAX_MB") || !strings.Contains(err.Error(), "FS_FTP_MAX_MB") || !strings.Contains(err.Error(), "FS_COMMAND_WAIT_SECONDS") {
		t.Fatalf("want both named, got %v", err)
	}
}

func TestTheTeltonikaIOFileIsRefused(t *testing.T) {
	platform(t)
	t.Setenv("FS_TELTONIKA_IO_FILE", "/etc/io.json")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "sensors") {
		t.Fatalf("started with FS_TELTONIKA_IO_FILE set: %v", err)
	}
}
