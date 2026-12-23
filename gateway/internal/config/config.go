// Every knob the gateway has, read from the environment once at start.
// Defaults are the ones that make a laptop run work; production sets the rest.
package config

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/assettrackhq/routly/gateway/internal/api"
	"github.com/assettrackhq/routly/gateway/internal/ftp"
	"github.com/assettrackhq/routly/gateway/internal/media"
	"github.com/assettrackhq/routly/gateway/internal/meter"
	"github.com/assettrackhq/routly/gateway/internal/sink"
)

type Config struct {
	// JT808Addr is where cameras connect.
	JT808Addr string
	// TeltonikaAddr is where Teltonika trackers connect.
	TeltonikaAddr string
	// HowenAddr is where Howen recorders on their own H-protocol connect. Empty keeps
	// the listener off: a recorder is pointed at it on purpose, never found by default.
	HowenAddr string
	// N9MAddr is where Streamax N9M recorders connect. Empty keeps the listener off,
	// like Howen. N9MPublicPort is the port a recorder is told to dial for its live
	// media: the port of N9MAddr unless FS_N9M_PUBLIC_PORT overrides it.
	N9MAddr       string
	N9MPublicPort int
	AttachAddr    string
	APIAddr       string
	// APIReadTimeout and APIWriteTimeout bound one control API request; the write side has to
	// outlast the longest wait for a camera. HTTPIdleTimeout is how long a kept-alive
	// connection may sit unused on either listener.
	APIReadTimeout  time.Duration
	APIWriteTimeout time.Duration
	HTTPIdleTimeout time.Duration

	// PublicHost is what the gateway tells a camera to dial for attachments. Behind NAT
	// it is not the address the listener is bound to, which is why it is separate.
	PublicHost string
	AttachPort int

	// The three are named as the server names them, so one environment file serves both.
	IngestURL    string
	IngestSecret string
	GatewayToken string

	MediaDir string
	// S3 is where clips go when there is a bucket: the gateway's disk holds nothing that
	// has to survive it. An empty bucket name keeps everything local, which is the laptop.
	S3Endpoint string
	S3Bucket   string
	S3Region   string
	S3Key      string
	S3Secret   string

	// The FTP receiver a camera uploads a card window to. It is ours because the
	// alternative is a third party holding the only copy of the evidence, and because a
	// file on somebody else's disk never becomes a clip on a screen.
	FTPAddr string
	// FTPPublicHost and FTPPublicPort are what the camera is told to dial: behind NAT
	// they are not the address the listener is bound to. An empty host disables the
	// receiver, and the platform then has to name an FTP server of its own.
	FTPPublicHost string
	FTPPublicPort int
	FTPUser       string
	FTPPass       string

	// The receiver for a camera that POSTs its files over HTTP instead of pushing them
	// over the 808 socket. Its own listener, not a route on the control API: that API is
	// one bearer token on every route and a camera has no token, only a URL it was given.
	// Empty, the default, leaves the port closed.
	UploadAddr string
	// UploadMaxMB is the largest body accepted. A camera that has been saving clips for a
	// week will try to send the week.
	UploadMaxMB int
	// UploadSpools is how many uploads may hold a file on disk while they wait for the part
	// that names their device. Each is up to UploadMaxMB written for a sender not yet checked.
	UploadSpools int
	// UploadReadTimeout is how long one upload request may take to arrive, counted from its
	// headers. It is sized for the largest body on a slow mobile link, not for a normal one.
	UploadReadTimeout time.Duration
	// FTPPassiveFrom and FTPPassiveTo are the ports a data connection may use. A camera
	// behind NAT can only reach the ones somebody forwarded, so this is a range, not a
	// random port.
	FTPPassiveFrom int
	FTPPassiveTo   int

	// DeviceTZ is the zone a camera's clock is read in unless it declares its own.
	// JT/T 808 says GMT+8.
	DeviceTZ *time.Location
	// ClocksFile keeps each camera's declared zone across restarts; empty keeps none.
	ClocksFile string

	// MediaServer is the host:port a camera streams live video to (JT/T 1078).
	MediaServer string
	MediaTCP    int
	MediaUDP    int
	// LiveAddr is where that stream is actually received; MediaServer is only what the
	// camera is told, and behind NAT the two are not the same string.
	LiveAddr string
	// LiveDir holds the playlists and segments the platform serves to a browser.
	LiveDir string
	FFmpeg  string
	// LiveSegment is one .ts file. A shorter segment is less delay and more requests.
	LiveSegment time.Duration
	LiveKeep    int

	// AllowIdents and AllowFile are the device numbers this gateway will talk to: the ones
	// named directly, and a file with one per line that is re-read as it changes. Both empty
	// accepts every camera that dials in — a bench, never a deployment, since the JT/T 808
	// port has to be reachable from any mobile network.
	AllowIdents []string
	AllowFile   string

	// RawLog is where messages and additions the gateway cannot read are written down,
	// bytes and all. Empty keeps the journal in memory only, which is the normal state:
	// it is opened for the days around a camera model nobody has profiled yet.
	RawLog string

	// ProfileIdents and ProfileFiles say which cameras run which vendor profile, named
	// the same two ways as the allowlist and keyed by profile name:
	//
	//	FS_PROFILE_IDENTS=jimi=358001,358002;streamax-bus=2080229926
	//	FS_PROFILE_FILE=jimi=/etc/routly/jimi.txt;streamax-bus=/etc/routly/bus.txt
	//
	// A profile reads additions the standard leaves open, or reads an id JT/T 1078 has
	// already spent as the vendor's own — which no byte on the wire tells apart, so
	// naming the wrong camera loses it the standard's reading of that id. Naming none,
	// the default, reads every camera as plain 808, 1078 and T/JSATL12.
	ProfileIdents map[string][]string
	ProfileFiles  map[string]string
	// ProfileDefault is the profile for every camera no list names, which is the whole of
	// a single-vendor fleet: one variable, and nothing to keep up to date per camera.
	ProfileDefault string

	// DialectFiles are vendor dialects read at start, in order. What one claims the next
	// never sees, and what none of them claim goes to the raw journal.
	DialectFiles []string

	// MaxConns and MaxConnsPerIP cap the sockets open on each camera-facing port (808,
	// Teltonika, Howen, N9M, media, FTP), in total and from one remote address; zero is no cap. PreAuthTimeout is how long a socket may stay silent, or
	// say nothing a camera on the allowlist would, before it is closed.
	MaxConns       int
	MaxConnsPerIP  int
	PreAuthTimeout time.Duration

	// SessionIdle closes a camera session that has sent nothing for that long, heartbeats
	// included. ActivityReport is the least time between two reports of a camera's last traffic.
	SessionIdle    time.Duration
	ActivityReport time.Duration

	QueueSize     int
	BatchMax      int
	BatchInterval time.Duration

	// SpoolDir is where batches the platform refused, and items the queue had no room for,
	// wait for it to come back; SpoolMaxMB is the floor under the disk: over it, the oldest
	// batch is dropped. Zero megabytes turns the spool off: a refused batch is retried five
	// times and then lost, and a full queue drops.
	SpoolDir   string
	SpoolMaxMB int
	// ReplayEvery is how often the spooled backlog is offered to the platform again.
	ReplayEvery time.Duration

	// UsageFile keeps each camera's traffic totals across a restart, beside the spool and never
	// in it, where they would be read as a batch. UsageEvery is how often they are sent.
	UsageFile  string
	UsageEvery time.Duration

	// FTPIdle closes an FTP control socket that has said nothing; a camera uploading holds it
	// silent for the whole transfer. FTPMaxMB is the largest file one FTP transfer may carry.
	FTPIdle  time.Duration
	FTPMaxMB int
	// S3PartMB is both the part of a multipart upload and the memory one upload holds.
	S3PartMB int

	// CommandWait is how long a control API call waits for a camera's answer, FrameWait for
	// a still, and ShutdownWait for the HTTP servers to finish what is in flight on a signal.
	CommandWait  time.Duration
	FrameWait    time.Duration
	ShutdownWait time.Duration
}

func Load() (Config, error) {
	var ev envErrors
	tz := env("FS_DEVICE_TZ", "Asia/Shanghai")
	loc, err := time.LoadLocation(tz)
	if err != nil {
		return Config{}, fmt.Errorf("FS_DEVICE_TZ %q: %w", tz, err)
	}
	mediaTCP := ev.port("FS_MEDIA_TCP_PORT", 1078, false)
	n9mAddr := env("FS_N9M_ADDR", "")
	n9mPort := 0
	if _, port, err := net.SplitHostPort(n9mAddr); err == nil {
		n9mPort, _ = strconv.Atoi(port)
	}
	c := Config{
		JT808Addr:         env("FS_JT808_ADDR", "0.0.0.0:8808"),
		TeltonikaAddr:     env("FS_TELTONIKA_ADDR", "0.0.0.0:5027"),
		HowenAddr:         env("FS_HOWEN_ADDR", ""),
		N9MAddr:           n9mAddr,
		N9MPublicPort:     ev.port("FS_N9M_PUBLIC_PORT", n9mPort, n9mAddr == ""),
		AttachAddr:        env("FS_ATTACH_ADDR", "0.0.0.0:8809"),
		APIAddr:           env("FS_API_ADDR", "127.0.0.1:8080"),
		PublicHost:        env("FS_PUBLIC_HOST", "127.0.0.1"),
		AttachPort:        ev.port("FS_ATTACH_PORT", 8809, false),
		IngestURL:         os.Getenv("FS_INGEST_URL"),
		IngestSecret:      os.Getenv("FS_INGEST_SECRET"),
		GatewayToken:      os.Getenv("FS_GATEWAY_TOKEN"),
		MediaDir:          env("FS_MEDIA_DIR", "./media"),
		S3Endpoint:        os.Getenv("FS_S3_ENDPOINT"),
		S3Bucket:          os.Getenv("FS_S3_BUCKET"),
		S3Region:          env("FS_S3_REGION", media.DefaultRegion),
		S3Key:             os.Getenv("FS_S3_KEY"),
		S3Secret:          os.Getenv("FS_S3_SECRET"),
		FTPAddr:           env("FS_FTP_ADDR", "0.0.0.0:8821"),
		FTPPublicHost:     os.Getenv("FS_FTP_PUBLIC_HOST"),
		FTPPublicPort:     ev.port("FS_FTP_PUBLIC_PORT", 8821, false),
		UploadAddr:        os.Getenv("FS_UPLOAD_ADDR"),
		UploadMaxMB:       ev.int("FS_UPLOAD_MAX_MB", 256),
		UploadSpools:      ev.int("FS_UPLOAD_SPOOLS", 4),
		UploadReadTimeout: time.Duration(ev.int("FS_UPLOAD_READ_TIMEOUT_SECONDS", 900)) * time.Second,
		APIReadTimeout:    time.Duration(ev.int("FS_API_READ_TIMEOUT_SECONDS", 30)) * time.Second,
		APIWriteTimeout:   time.Duration(ev.int("FS_API_WRITE_TIMEOUT_SECONDS", 120)) * time.Second,
		HTTPIdleTimeout:   time.Duration(ev.int("FS_HTTP_IDLE_TIMEOUT_SECONDS", 120)) * time.Second,
		FTPUser:           env("FS_FTP_USER", "routly"),
		FTPPass:           os.Getenv("FS_FTP_PASS"),
		FTPPassiveFrom:    ev.port("FS_FTP_PASSIVE_FROM", 0, true),
		FTPPassiveTo:      ev.port("FS_FTP_PASSIVE_TO", 0, true),
		DeviceTZ:          loc,
		ClocksFile:        env("FS_CLOCKS_FILE", filepath.Join(env("FS_MEDIA_DIR", "./media"), "clocks.json")),
		MediaServer:       env("FS_MEDIA_SERVER", "127.0.0.1"),
		MediaTCP:          mediaTCP,
		MediaUDP:          ev.port("FS_MEDIA_UDP_PORT", 0, true),
		LiveAddr:          env("FS_LIVE_ADDR", fmt.Sprintf("0.0.0.0:%d", mediaTCP)),
		LiveDir:           env("FS_LIVE_DIR", filepath.Join(env("FS_MEDIA_DIR", "./media"), "live")),
		FFmpeg:            env("FS_FFMPEG", "ffmpeg"),
		LiveSegment:       time.Duration(ev.int("FS_LIVE_SEGMENT_SECONDS", 1)) * time.Second,
		LiveKeep:          ev.int("FS_LIVE_KEEP", 6),
		AllowIdents:       list(os.Getenv("FS_ALLOW_IDENTS")),
		AllowFile:         os.Getenv("FS_ALLOW_FILE"),
		ProfileIdents:     pairsList("FS_PROFILE_IDENTS"),
		ProfileFiles:      pairs("FS_PROFILE_FILE"),
		ProfileDefault:    os.Getenv("FS_PROFILE_DEFAULT"),
		RawLog:            os.Getenv("FS_RAW_LOG"),
		DialectFiles:      list(os.Getenv("FS_DIALECT_FILE")),
		MaxConns:          ev.int("FS_MAX_CONNS", 10000),
		MaxConnsPerIP:     ev.int("FS_MAX_CONNS_PER_IP", 100),
		PreAuthTimeout:    time.Duration(ev.int("FS_PREAUTH_TIMEOUT_SECONDS", 30)) * time.Second,
		SessionIdle:       time.Duration(ev.int("FS_SESSION_IDLE_MINUTES", 10)) * time.Minute,
		ActivityReport:    time.Duration(ev.int("FS_ACTIVITY_REPORT_SECONDS", 60)) * time.Second,
		QueueSize:         ev.int("FS_QUEUE_SIZE", sink.DefaultQueue),
		BatchMax:          ev.int("FS_BATCH_MAX", sink.DefaultBatchMax),
		BatchInterval:     ev.duration("FS_BATCH_INTERVAL_MS", sink.DefaultInterval, time.Millisecond),
		SpoolDir:          env("FS_SPOOL_DIR", filepath.Join(env("FS_MEDIA_DIR", "./media"), "spool")),
		SpoolMaxMB:        ev.int("FS_SPOOL_MAX_MB", 512),
		ReplayEvery:       ev.duration("FS_REPLAY_SECONDS", sink.DefaultReplayEvery, time.Second),
		UsageEvery:        ev.duration("FS_USAGE_SECONDS", meter.DefaultEvery, time.Second),
		FTPIdle:           ev.duration("FS_FTP_IDLE_MINUTES", ftp.DefaultIdle, time.Minute),
		FTPMaxMB:          ev.int("FS_FTP_MAX_MB", ftp.DefaultMaxBytes>>20),
		S3PartMB:          ev.int("FS_S3_PART_MB", media.DefaultPartSize>>20),
		CommandWait:       ev.duration("FS_COMMAND_WAIT_SECONDS", api.DefaultCommandWait, time.Second),
		FrameWait:         ev.duration("FS_FRAME_WAIT_SECONDS", api.DefaultFrameWait, time.Second),
		// Ten seconds is long enough for a control call to get its answer and short of what an
		// orchestrator waits before it kills the process.
		ShutdownWait: ev.duration("FS_SHUTDOWN_SECONDS", 10*time.Second, time.Second),
	}
	c.UsageFile = env("FS_USAGE_FILE", usageBeside(c.SpoolDir))
	if c.IngestURL == "" {
		ev.add(errors.New("FS_INGEST_URL is required"))
	}
	// The server refuses unsigned batches unless it is told FS_INGEST_UNSIGNED=yes, and the
	// same word lets the gateway send them: a laptop says it on both sides.
	if c.IngestSecret == "" && os.Getenv("FS_INGEST_UNSIGNED") != "yes" {
		ev.add(errors.New("FS_INGEST_SECRET is required: set the server's, or FS_INGEST_UNSIGNED=yes on a laptop"))
	}
	// An install that named its IO elements would otherwise lose those names without a word.
	if os.Getenv("FS_TELTONIKA_IO_FILE") != "" {
		ev.add(errors.New("FS_TELTONIKA_IO_FILE is gone: parameters arrive as teltonika.<id>, name and scale them with sensors instead"))
	}
	if c.GatewayToken == "" {
		ev.add(errors.New("FS_GATEWAY_TOKEN is required: the control API sends orders to every camera"))
	}
	if (c.FTPPassiveFrom == 0) != (c.FTPPassiveTo == 0) {
		ev.add(errors.New("FS_FTP_PASSIVE_FROM and FS_FTP_PASSIVE_TO are set together or not at all"))
	} else if c.FTPPassiveFrom > c.FTPPassiveTo {
		ev.add(fmt.Errorf("FS_FTP_PASSIVE_FROM %d is above FS_FTP_PASSIVE_TO %d", c.FTPPassiveFrom, c.FTPPassiveTo))
	}
	// An FTP listener without a password would let any camera that finds the port write into
	// the media store.
	if c.FTPPublicHost != "" && c.FTPPass == "" {
		ev.add(errors.New("FS_FTP_PASS is required when FS_FTP_PUBLIC_HOST is set"))
	}
	for key, d := range map[string]time.Duration{
		"FS_UPLOAD_READ_TIMEOUT_SECONDS": c.UploadReadTimeout, "FS_API_READ_TIMEOUT_SECONDS": c.APIReadTimeout,
		"FS_API_WRITE_TIMEOUT_SECONDS": c.APIWriteTimeout, "FS_HTTP_IDLE_TIMEOUT_SECONDS": c.HTTPIdleTimeout,
		"FS_SESSION_IDLE_MINUTES": c.SessionIdle, "FS_ACTIVITY_REPORT_SECONDS": c.ActivityReport,
		"FS_PREAUTH_TIMEOUT_SECONDS": c.PreAuthTimeout, "FS_BATCH_INTERVAL_MS": c.BatchInterval,
		"FS_REPLAY_SECONDS": c.ReplayEvery, "FS_USAGE_SECONDS": c.UsageEvery, "FS_FTP_IDLE_MINUTES": c.FTPIdle,
		"FS_COMMAND_WAIT_SECONDS": c.CommandWait, "FS_FRAME_WAIT_SECONDS": c.FrameWait,
		"FS_SHUTDOWN_SECONDS": c.ShutdownWait,
	} {
		if d <= 0 {
			ev.add(fmt.Errorf("%s must be above zero", key))
		}
	}
	for key, n := range map[string]int{"FS_FTP_MAX_MB": c.FTPMaxMB, "FS_S3_PART_MB": c.S3PartMB, "FS_UPLOAD_MAX_MB": c.UploadMaxMB, "FS_UPLOAD_SPOOLS": c.UploadSpools} {
		if n <= 0 {
			ev.add(fmt.Errorf("%s must be above zero", key))
		}
	}
	for key, n := range map[string]int{"FS_MAX_CONNS": c.MaxConns, "FS_MAX_CONNS_PER_IP": c.MaxConnsPerIP} {
		if n < 0 {
			ev.add(fmt.Errorf("%s %d is negative: 0 removes the cap", key, n))
		}
	}
	if c.SpoolMaxMB < 0 {
		ev.add(fmt.Errorf("FS_SPOOL_MAX_MB %d is negative: 0 turns the spool off", c.SpoolMaxMB))
	}
	if err := ev.err(); err != nil {
		return c, err
	}
	if c.IngestSecret == "" {
		slog.Warn("FS_INGEST_UNSIGNED=yes: batches reach the platform unsigned")
	}
	return c, nil
}

// ProfilesFor is the part of ProfileIdents and ProfileFiles whose profile name ours accepts.
// The camera and the tracker listeners read different vendors out of the same two variables.
func (c Config) ProfilesFor(ours func(name string) bool) (map[string][]string, map[string]string) {
	idents, files := map[string][]string{}, map[string]string{}
	for name, ids := range c.ProfileIdents {
		if ours(name) {
			idents[name] = ids
		}
	}
	for name, path := range c.ProfileFiles {
		if ours(name) {
			files[name] = path
		}
	}
	return idents, files
}

// usageBeside puts the traffic totals next to the spool directory. No spool keeps them in
// memory only.
func usageBeside(spool string) string {
	if spool == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(filepath.Clean(spool)), "usage.json")
}

// envErrors collects every setting that could not be read, so a deployment learns all of
// them from one start rather than one per restart.
type envErrors struct{ errs []error }

func (e *envErrors) add(err error) { e.errs = append(e.errs, err) }

func (e *envErrors) err() error { return errors.Join(e.errs...) }

// duration reads a whole number of unit, falling back to a default the package that uses it
// keeps beside its reason.
func (e *envErrors) duration(key string, fallback, unit time.Duration) time.Duration {
	return time.Duration(e.int(key, int(fallback/unit))) * unit
}

// int reads a whole number. Unset is the fallback; set and unreadable is an error, because a
// typo that quietly becomes the default is a setting nobody knows is not in force.
func (e *envErrors) int(key string, fallback int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		e.add(fmt.Errorf("%s %q is not a whole number", key, v))
		return fallback
	}
	return n
}

// port reads a TCP port. Zero means "not set" for the few settings that document it.
func (e *envErrors) port(key string, fallback int, zeroOK bool) int {
	n := e.int(key, fallback)
	if n < 0 || n > 65535 || (n == 0 && !zeroOK) {
		e.add(fmt.Errorf("%s %d is not a port: 1 to 65535", key, n))
	}
	return n
}

// list splits a comma-separated setting and drops the empties, so a trailing comma or an
// unset variable is not a file named "".
// pairs reads name=value pairs separated by semicolons. A pair with no name or no value is
// dropped: half a setting is a typo, and acting on it would assign cameras by accident.
func pairs(key string) map[string]string {
	out := map[string]string{}
	for _, part := range strings.Split(os.Getenv(key), ";") {
		name, value, ok := strings.Cut(part, "=")
		name, value = strings.TrimSpace(name), strings.TrimSpace(value)
		if ok && name != "" && value != "" {
			out[name] = value
		}
	}
	return out
}

// pairsList is pairs whose values are comma-separated lists.
func pairsList(key string) map[string][]string {
	out := map[string][]string{}
	for name, value := range pairs(key) {
		if v := list(value); len(v) > 0 {
			out[name] = v
		}
	}
	return out
}

func list(v string) []string {
	var out []string
	for _, part := range strings.Split(v, ",") {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
