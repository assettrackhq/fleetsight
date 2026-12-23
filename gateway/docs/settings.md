# Settings

A number that cannot be read, a port outside 1 to 65535, or a passive port range with one end or
`FROM` above `TO` stops the gateway at start and names the variable, instead of falling back to a
default. The three settings the platform shares are named as the server names them, and none
has a default: without `FS_INGEST_URL`, `FS_INGEST_SECRET` or `FS_GATEWAY_TOKEN` the gateway does
not start. On a laptop `FS_INGEST_UNSIGNED=yes` lets it run without the secret, and it says so in
the log: batches then go unsigned.

| Variable | Default | Purpose |
|---|---|---|
| `FS_JT808_ADDR` | `0.0.0.0:8808` | JT/T 808 listener |
| `FS_N9M_ADDR` / `FS_N9M_PUBLIC_PORT` | off / listener port | Streamax N9M control and media listener, and the external port advertised for live video on `FS_MEDIA_SERVER`. Compose sets both the published and advertised port from `FS_N9M_PORT` (default 8810). |
| `FS_TELTONIKA_ADDR` | `0.0.0.0:5027` | Teltonika tracker listener (TCP) |
| `FS_HOWEN_ADDR` | — | Howen H-protocol listener; empty turns it off |
| `FS_ALLOW_IDENTS` / `FS_ALLOW_FILE` | — | empty accepts every camera. Bare entries are shared: N9M compares the full DSNO, JT/T 808 ignores leading zeroes. Use `n9m:0000123456` to admit only that recorder, not terminal `123456`. |
| `FS_ATTACH_ADDR` / `FS_ATTACH_PORT` | `0.0.0.0:8809` / `8809` | attachment listener, and the port told to the camera |
| `FS_PUBLIC_HOST` | `127.0.0.1` | the host told to the camera in `0x9208`; behind NAT it differs from the listener |
| `FS_API_ADDR` / `FS_GATEWAY_TOKEN` | `127.0.0.1:8080` / — | control API, and the bearer token every call to it carries |
| `FS_INGEST_URL` / `FS_INGEST_SECRET` | — / — | where batches go and the signing secret (`X-Routly-Signature: sha256=…` over `timestamp.body`) |
| `FS_MEDIA_DIR` | `./media` | local file store, `<ident>/<date>/<name>`; live, n9m-probe, spool, clocks.json and usage.json stay on disk even when a bucket is set |
| `FS_S3_BUCKET` | — | shared with the server: empty keeps clips and tachograph files on disk; set, both use the same S3-compatible bucket and key names; live, n9m-probe, spool, clocks.json and usage.json stay on disk either way |
| `FS_S3_ENDPOINT` / `FS_S3_REGION` | — / `eu-central-1` | storage endpoint without the bucket, e.g. `https://fsn1.your-objectstorage.com`; a name without a scheme gets `https://`; the server takes the same names and defaults |
| `FS_S3_PART_MB` | `8` | one part of a multipart upload, and the memory one upload holds; S3 needs at least `5` |
| `FS_S3_KEY` / `FS_S3_SECRET` | — | storage credentials, shared with the server; see [media](media.md) for the permissions the key needs |
| `FS_DEVICE_TZ` | `Asia/Shanghai` | zone a camera's clock is read in unless it declares its own ([delivery](delivery.md)); the standard's GMT+8 |
| `FS_CLOCKS_FILE` | `<FS_MEDIA_DIR>/clocks.json` | each camera's declared clock zone, kept across restarts; empty keeps none |
| `FS_MEDIA_SERVER`, `FS_MEDIA_TCP_PORT` | `127.0.0.1`, `1078` | where the camera is told to send live video in `0x9101` |
| `FS_LIVE_ADDR` | `0.0.0.0:<FS_MEDIA_TCP_PORT>` | where live video is received |
| `FS_LIVE_DIR` | `<FS_MEDIA_DIR>/live` | HLS playlists and segments |
| `FS_FFMPEG` | `ffmpeg` | ffmpeg binary |
| `FS_LIVE_SEGMENT_SECONDS`, `FS_LIVE_KEEP` | `1`, `6` | segment length and how many are kept |
| `FS_FTP_ADDR` | `0.0.0.0:8821` | FTP receiver for card uploads |
| `FS_FTP_PUBLIC_HOST` / `FS_FTP_PUBLIC_PORT` | — / `8821` | the FTP address told to the camera in `0x9206`; empty turns the receiver off |
| `FS_FTP_USER` / `FS_FTP_PASS` | `routly` / — | FTP login sent with the command; `FS_FTP_PASS` is required when `FS_FTP_PUBLIC_HOST` is set |
| `FS_FTP_PASSIVE_FROM` / `FS_FTP_PASSIVE_TO` | `0` / `0` | passive data port range; behind NAT, the forwarded ports |
| `FS_FTP_IDLE_MINUTES` / `FS_FTP_MAX_MB` | `30` / `1024` | an FTP control socket silent this long is closed; the largest file one transfer may carry |
| `FS_DIALECT_FILE` | — | dialect files, comma-separated; see [`dialects/`](../dialects/) |
| `FS_TELTONIKA_IO_FILE` | — | removed: the gateway refuses to start while it is set; name and scale IO elements with sensors, see [teltonika](teltonika.md) |
| `FS_PROFILE_IDENTS` / `FS_PROFILE_FILE` | — | vendor profile per device: `jimi=358001,358002;streamax-bus=2080229926`; empty turns profiles off |
| `FS_PROFILE_DEFAULT` | — | profile for every camera no list names |
| `FS_UPLOAD_ADDR` / `FS_UPLOAD_MAX_MB` | — / `256` | HTTP upload listener (Jimi); empty keeps it closed |
| `FS_UPLOAD_SPOOLS` | `4` | uploads that may hold a file on disk while waiting for the part naming their device; must be a positive integer, and past it the upload is answered 503 |
| `FS_UPLOAD_READ_TIMEOUT_SECONDS` | `900` | how long one upload may take to arrive; a stalled body is cut at this |
| `FS_API_READ_TIMEOUT_SECONDS` / `FS_API_WRITE_TIMEOUT_SECONDS` | `30` / `120` | control API request limits; the write side outlasts a still-frame wait |
| `FS_COMMAND_WAIT_SECONDS` / `FS_FRAME_WAIT_SECONDS` | `5` / `45` | how long a control API call waits for a camera's answer, and for a still |
| `FS_SHUTDOWN_SECONDS` | `10` | how long the HTTP servers get to finish what is in flight on a signal |
| `FS_HTTP_IDLE_TIMEOUT_SECONDS` | `120` | idle keep-alive connections on the API and upload listeners |
| `FS_RAW_LOG` | — | raw log file; empty keeps it in memory only, at `GET /v1/unknown` |
| `FS_SPOOL_DIR` / `FS_SPOOL_MAX_MB` | `<FS_MEDIA_DIR>/spool` / `512` | spool for undelivered batches; `0` MB turns it off |
| `FS_REPLAY_SECONDS` | `30` | how often the spooled backlog is offered to the platform again |
| `FS_USAGE_FILE` / `FS_USAGE_SECONDS` | `usage.json` beside the spool / `60` | each camera's traffic totals across a restart, and how often they are sent |
| `FS_MAX_CONNS` / `FS_MAX_CONNS_PER_IP` | `10000` / `100` | sockets open on each camera-facing port (808, Teltonika, Howen, media, FTP), in total and from one address, `0` removes the cap; cameras behind one carrier NAT share an address, so raise the second for a large fleet on one mobile network |
| `FS_PREAUTH_TIMEOUT_SECONDS` | `30` | a socket that has not sent a message from an allowed camera by then is closed |
| `FS_SESSION_IDLE_MINUTES` | `10` | a camera session that has sent nothing for this long, heartbeats included, is closed and reported offline |
| `FS_ACTIVITY_REPORT_SECONDS` | `60` | the least time between two reports of a connected camera's last traffic to the platform |
| `FS_QUEUE_SIZE`, `FS_BATCH_MAX`, `FS_BATCH_INTERVAL_MS` | `10000`, `200`, `1000` | delivery queue and batching |
