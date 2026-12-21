// Wires the three listeners — cameras, their attachments, and the platform's control calls.
// Nothing here has logic of its own; if something is hard to read, it belongs in a package.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
	"github.com/assettrackhq/fleetsight/gateway/internal/api"
	"github.com/assettrackhq/fleetsight/gateway/internal/attach"
	"github.com/assettrackhq/fleetsight/gateway/internal/clock"
	"github.com/assettrackhq/fleetsight/gateway/internal/config"
	"github.com/assettrackhq/fleetsight/gateway/internal/decode"
	"github.com/assettrackhq/fleetsight/gateway/internal/device"
	"github.com/assettrackhq/fleetsight/gateway/internal/ftp"
	"github.com/assettrackhq/fleetsight/gateway/internal/howenlink"
	"github.com/assettrackhq/fleetsight/gateway/internal/ingest"
	"github.com/assettrackhq/fleetsight/gateway/internal/live"
	"github.com/assettrackhq/fleetsight/gateway/internal/media"
	"github.com/assettrackhq/fleetsight/gateway/internal/meter"
	"github.com/assettrackhq/fleetsight/gateway/internal/n9mlink"
	"github.com/assettrackhq/fleetsight/gateway/internal/pull"
	"github.com/assettrackhq/fleetsight/gateway/internal/rawlog"
	"github.com/assettrackhq/fleetsight/gateway/internal/session"
	"github.com/assettrackhq/fleetsight/gateway/internal/sink"
	"github.com/assettrackhq/fleetsight/gateway/internal/teltonika"
	"github.com/assettrackhq/fleetsight/gateway/internal/upload"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: level()})))

	cfg, err := config.Load()
	if err != nil {
		slog.Error("configuration", slog.Any("err", err))
		os.Exit(1)
	}
	store, err := newStore(cfg)
	if err != nil {
		slog.Error("media store", slog.Any("err", err))
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	out := sink.New(sink.Options{
		URL: cfg.IngestURL, Secret: cfg.IngestSecret,
		Queue: cfg.QueueSize, BatchMax: cfg.BatchMax, Interval: cfg.BatchInterval, ReplayEvery: cfg.ReplayEvery,
		SpoolDir: cfg.SpoolDir, SpoolMaxBytes: int64(cfg.SpoolMaxMB) << 20,
	})
	// The sink outlives the signal: it stops only after every listener that feeds it has,
	// so what they accepted during shutdown is delivered or spooled rather than dropped.
	sinkCtx, stopSink := context.WithCancel(context.Background())
	sinkDone := make(chan struct{})
	go func() {
		out.Run(sinkCtx)
		close(sinkDone)
	}()

	// What this build does not understand. A camera model the factory has not documented
	// says things nobody reads, and this is the only place that admits it.
	raw, err := rawlog.Open(cfg.RawLog, time.Now)
	if err != nil {
		slog.Error("raw log", slog.Any("err", err))
		os.Exit(1)
	}
	defer raw.Close()

	clocks, err := clock.Open(cfg.ClocksFile)
	if err != nil {
		slog.Error("camera clocks", slog.Any("err", err))
		os.Exit(1)
	}
	dec := &decode.Decoder{Loc: cfg.DeviceTZ, Clocks: clocks, Now: time.Now}
	for _, path := range cfg.DialectFiles {
		dial, err := decode.LoadDialect(path)
		if err != nil {
			slog.Error("dialect", slog.Any("err", err))
			os.Exit(1)
		}
		dec.Dial = append(dec.Dial, dial)
		slog.Info("dialect loaded", slog.String("name", dial.Name()), slog.String("file", path))
	}
	// Which cameras run which vendor profile. Nothing on the wire says a camera's vendor,
	// and a profile can read an id the standard also uses, so an unnamed camera is read
	// as plain 808 and 1078 — which costs nothing until a deployment names one.
	tIdents, tFiles := cfg.ProfilesFor(teltonika.IsProfile)
	cIdents, cFiles := cfg.ProfilesFor(func(name string) bool { return !teltonika.IsProfile(name) })
	profiles, err := ingest.NewProfiles(cIdents, cFiles, cfg.ProfileDefault)
	if err != nil {
		slog.Error("profiles", slog.Any("err", err))
		os.Exit(1)
	}
	dec.Profile = profiles.For
	slog.Info("profiles",
		slog.String("assigned", profiles.Describe()),
		slog.String("builtIn", strings.Join(decode.ProfileNames(), ", ")))
	dec.Unknown = func(id uint8, data []byte, f decode.Frame) {
		raw.Note("addition", f.Ident, uint32(id), data)
	}
	// What every camera's SIM moves through this gateway, per day: what a data plan bills.
	traffic := meter.Open(cfg.UsageFile, time.Now)
	usageDone := make(chan struct{})
	go func() {
		defer close(usageDone)
		traffic.Report(ctx, cfg.UsageEvery, out.Usage)
	}()

	// What the gateway told which camera to upload, so a file that lands under a request
	// id and a result that arrives an hour later both have a name.
	pulls := pull.New(time.Now)

	// One list for both doors: a camera that may not connect to the socket may not put
	// files on the shelf either, and two lists would drift.
	allow := &admit.Allowlist{Path: cfg.AllowFile, Fixed: cfg.AllowIdents}

	// One book for every listener, so the control API sees every connected device.
	sessions := session.New(out, cfg.ActivityReport, time.Now)

	// One shelf for every inlet. A file that arrives on a socket the meter already counts
	// goes on it uncounted; one that arrives on its own connection is counted here.
	shelf := media.Keeper{Store: store, Sink: out}
	counted := media.Keeper{Store: store, Sink: out, Meter: traffic}

	cameras := ingest.New(ingest.Options{
		Addr: cfg.JT808Addr, AttachHost: cfg.PublicHost, AttachPort: cfg.AttachPort,
		Decoder: dec, Sink: out, Files: shelf, Pulls: pulls, Raw: raw,
		Allow: allow, Meter: traffic,
		MaxConns: cfg.MaxConns, MaxConnsPerIP: cfg.MaxConnsPerIP, PreAuthTimeout: cfg.PreAuthTimeout,
		SessionIdle: cfg.SessionIdle, ActivityReport: cfg.ActivityReport, Sessions: sessions,
	})
	go func() {
		if err := cameras.Run(); err != nil {
			slog.Error("camera listener", slog.Any("err", err))
			stop()
		}
	}()

	trackerProfiles, err := teltonika.NewProfiles(tIdents, tFiles)
	if err != nil {
		slog.Error("teltonika profiles", slog.Any("err", err))
		os.Exit(1)
	}
	slog.Info("teltonika profiles", slog.String("assigned", trackerProfiles.Describe()))
	trackers := teltonika.New(teltonika.Options{
		Addr: cfg.TeltonikaAddr, Sink: out, Allow: allow, Meter: traffic,
		MaxConns: cfg.MaxConns, MaxConnsPerIP: cfg.MaxConnsPerIP,
		PreAuthTimeout: cfg.PreAuthTimeout, SessionIdle: cfg.SessionIdle,
		ActivityReport: cfg.ActivityReport, Sessions: sessions,
		Tables: trackerProfiles.For,
	})
	go func() {
		if err := trackers.Run(); err != nil {
			slog.Error("tracker listener", slog.Any("err", err))
			stop()
		}
	}()

	var recorders *howenlink.Server
	if cfg.HowenAddr != "" {
		recorders = howenlink.New(howenlink.Options{
			Addr: cfg.HowenAddr, Decoder: dec, Sink: out, Raw: raw, Allow: allow, Meter: traffic,
			MaxConns: cfg.MaxConns, MaxConnsPerIP: cfg.MaxConnsPerIP, PreAuthTimeout: cfg.PreAuthTimeout,
			SessionIdle: cfg.SessionIdle, ActivityReport: cfg.ActivityReport, Sessions: sessions,
		})
		go func() {
			if err := recorders.Run(); err != nil {
				slog.Error("howen listener", slog.Any("err", err))
				stop()
			}
		}()
	}

	files := attach.New(attach.Options{
		Addr: cfg.AttachAddr, Files: counted, Loc: cfg.DeviceTZ, Clocks: clocks,
		Allows: allow.Allows,
	})
	go func() {
		if err := files.Run(); err != nil {
			slog.Error("attachment listener", slog.Any("err", err))
			stop()
		}
	}()

	// The FTP receiver: a camera told to pull a window off its card uploads it here, into
	// a directory named after the request that asked for it.
	var cards *ftp.Server
	if cfg.FTPPublicHost != "" {
		collector := ftp.Collector{Files: counted, Pulls: pulls}
		cards = ftp.New(ftp.Options{
			Addr: cfg.FTPAddr, User: cfg.FTPUser, Pass: cfg.FTPPass,
			PublicIP:    cfg.FTPPublicHost,
			PassiveFrom: cfg.FTPPassiveFrom, PassiveTo: cfg.FTPPassiveTo,
			Stored: collector.Stored, Store: collector.Put,
			MaxConns: cfg.MaxConns, MaxConnsPerIP: cfg.MaxConnsPerIP, PreAuthTimeout: cfg.PreAuthTimeout,
			Idle: cfg.FTPIdle, MaxBytes: int64(cfg.FTPMaxMB) << 20,
		})
		go func() {
			if err := cards.ListenAndServe(); err != nil {
				slog.Error("ftp listener", slog.Any("err", err))
				stop()
			}
		}()
		if cfg.FTPPass == "" {
			slog.Warn("FS_FTP_PASS is unset: any camera that finds the port can upload")
		}
	} else {
		slog.Warn("FS_FTP_PUBLIC_HOST is unset: card pulls have nowhere to land unless the platform names an FTP server")
	}

	// The media server: cameras dial it after a 0x9101 and push video, and it resolves
	// the twelve digits they carry back to the ident everything else is keyed by.
	// A session somebody pressed record on becomes one file in the same store as every
	// other clip; the segments never leave this disk.
	keep := live.Collector{Files: shelf}
	streams := live.New(live.Options{
		Addr: cfg.LiveAddr, Dir: cfg.LiveDir, FFmpeg: cfg.FFmpeg,
		Segment: cfg.LiveSegment, Keep: cfg.LiveKeep,
		Ident:    sessions.ForSIM,
		Known:    func(ident string) bool { return sessions.Has("jt808", ident) },
		Recorded: keep.Keep,
		Meter:    traffic,
		MaxConns: cfg.MaxConns, MaxConnsPerIP: cfg.MaxConnsPerIP, PreAuthTimeout: cfg.PreAuthTimeout,
	})
	go func() {
		if err := streams.Run(); err != nil {
			slog.Error("media listener", slog.Any("err", err))
			stop()
		}
	}()

	// N9M recorders dial the public media address for live video on the listener they
	// reached for control, so this listener reads the media handshake itself and feeds
	// the writer above.
	var n9ms *n9mlink.Server
	if cfg.N9MAddr != "" {
		n9ms = n9mlink.New(n9mlink.Options{
			Addr: cfg.N9MAddr, MediaAddr: net.JoinHostPort(cfg.MediaServer, strconv.Itoa(cfg.N9MPublicPort)),
			Decoder: dec, Sink: out, Raw: raw, Allow: allow, Meter: traffic,
			MaxConns: cfg.MaxConns, MaxConnsPerIP: cfg.MaxConnsPerIP, PreAuthTimeout: cfg.PreAuthTimeout,
			SessionIdle: cfg.SessionIdle, ActivityReport: cfg.ActivityReport, Sessions: sessions,
			Live: streams, CommandWait: cfg.CommandWait, MediaDir: cfg.MediaDir,
		})
		go func() {
			if err := n9ms.Run(); err != nil {
				slog.Error("n9m listener", slog.Any("err", err))
				stop()
			}
		}()
	}

	// The file callback: a camera whose dialect uploads over HTTP posts here.
	var uploads *http.Server
	if cfg.UploadAddr != "" {
		uploads = newUploadServer(cfg, upload.Handler(upload.Options{
			Files: counted, Allows: allow.Allows,
			MaxBytes: int64(cfg.UploadMaxMB) << 20,
			Spools:   cfg.UploadSpools, Now: time.Now,
		}))
		go func() {
			if err := uploads.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				slog.Error("upload listener", slog.Any("err", err))
				stop()
			}
		}()
		if allow.Open() {
			slog.Warn("the upload port is open and no camera list is set: anything that finds it can store files",
				slog.String("addr", cfg.UploadAddr))
		}
	}

	var n9mLive api.N9MLive
	var n9mRaw api.N9MRaw
	if n9ms != nil {
		n9mLive = n9ms
		n9mRaw = n9ms
	}
	srv := newAPIServer(cfg, api.Handler(api.Options{
		Token: cfg.GatewayToken, Server: cameras, Sink: out,
		Devices:   device.Router{cameras, trackers},
		Profiles:  profiles.Describe(),
		MediaHost: cfg.MediaServer, MediaTCP: cfg.MediaTCP, MediaUDP: cfg.MediaUDP,
		AttachHost: cfg.PublicHost, AttachPort: cfg.AttachPort,
		FTPHost: cfg.FTPPublicHost, FTPPort: cfg.FTPPublicPort,
		FTPUser: cfg.FTPUser, FTPPass: cfg.FTPPass,
		Pulls: pulls, Live: streams, N9MLive: n9mLive, N9MRaw: n9mRaw, HowenReach: recorders, Loc: cfg.DeviceTZ, Clocks: clocks, Raw: raw,
		CommandWait: cfg.CommandWait, FrameWait: cfg.FrameWait,
	}))
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("control api", slog.Any("err", err))
			stop()
		}
	}()

	slog.Info("gateway up",
		slog.String("jt808", cfg.JT808Addr),
		slog.String("howen", pick(cfg.HowenAddr == "", "off", cfg.HowenAddr)),
		slog.String("n9m", pick(cfg.N9MAddr == "", "off", cfg.N9MAddr)),
		slog.String("attachments", cfg.AttachAddr),
		slog.String("media", cfg.LiveAddr),
		slog.String("ftp", pick(cfg.FTPPublicHost == "", "off", cfg.FTPAddr)),
		slog.String("api", cfg.APIAddr),
		slog.String("uploads", pick(cfg.UploadAddr == "", "off", cfg.UploadAddr)),
		slog.String("platform", cfg.IngestURL),
		slog.String("deviceClock", cfg.DeviceTZ.String()))

	<-ctx.Done()
	slog.Info("shutting down, flushing the queue")
	shutdown, cancel := context.WithTimeout(context.Background(), cfg.ShutdownWait)
	defer cancel()
	var wg sync.WaitGroup
	for _, closeOne := range []func(){
		func() { _ = srv.Shutdown(shutdown) },
		func() {
			if uploads != nil {
				_ = uploads.Shutdown(shutdown)
			}
		},
		func() {
			if cards != nil {
				_ = cards.Shutdown(shutdown)
			}
		},
		// Close waits for the camera handlers only up to its close wait: one still running after
		// that can reach the sink after wg.Wait below.
		func() { _ = cameras.Close() },
		func() { _ = trackers.Close() },
		func() {
			if recorders != nil {
				_ = recorders.Close()
			}
		},
		func() {
			if n9ms != nil {
				_ = n9ms.Close()
			}
		},
		func() { _ = files.Close() },
		func() { _ = streams.Close() },
	} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			closeOne()
		}()
	}
	wg.Wait()
	<-usageDone
	traffic.Send(out.Usage)
	stopSink()
	<-sinkDone
}

func pick[T any](yes bool, a, b T) T {
	if yes {
		return a
	}
	return b
}

func level() slog.Level {
	if os.Getenv("FS_DEBUG") != "" {
		return slog.LevelDebug
	}
	return slog.LevelInfo
}

// newStore decides where clip bytes live. A bucket is the answer in production — the
// gateway is a process that can be replaced at any minute, and evidence on its disk is
// evidence on one machine. Without one it writes to a directory, which is a laptop and
// the docker-compose stack.
func newStore(cfg config.Config) (media.Store, error) {
	if cfg.S3Bucket == "" {
		slog.Warn("no bucket configured: clips stay on this gateway's disk", slog.String("dir", cfg.MediaDir))
		return media.NewDir(cfg.MediaDir)
	}
	slog.Info("clips go to object storage", slog.String("bucket", cfg.S3Bucket), slog.String("endpoint", cfg.S3Endpoint))
	return media.NewS3(media.S3{
		Endpoint: cfg.S3Endpoint, Bucket: cfg.S3Bucket, Region: cfg.S3Region,
		Key: cfg.S3Key, Secret: cfg.S3Secret, PartSize: int64(cfg.S3PartMB) << 20,
	})
}
