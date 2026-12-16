# Development

## Simulated devices

`go run ./cmd/fake-camera -addr 127.0.0.1:8808 -every 2s -alarm-every 3` registers, drives a loop,
raises ADAS and DMS alarms, answers commands, acknowledges `0x9208` and streams H.264 on `0x9101`.

`go run github.com/assettrackhq/teltonika/cmd/fake-tracker -addr 127.0.0.1:5027 -imei 356307042441013`
comes with the protocol module: it logs in, sends AVL records and answers Codec 12 commands.

## Layout

```
cmd/fleetsight-gateway   wires the listeners and shuts down on a signal
cmd/fake-camera          a simulated camera, including an H.264 stream on 0x9101
cmd/loadgen              N simulated cameras at once, for capacity tests
internal/admit           the allowlist, the refused numbers, the connection gate every listener shares
internal/clock           each camera's learned clock offset
internal/contract        what is sent to the platform
internal/device          the neutral command and its routing to the listener that holds the device
internal/hangup          why a device's socket ended
internal/howenlink       Howen H-protocol listener
internal/meter           bytes per device per UTC day
internal/teltonika       Teltonika listener, Codec 12 commands, record mapping
internal/decode          wire to contract: positions, 苏标, 1078 alarms, alarm bits, severity,
                         dialects and vendor profiles
internal/ingest          sessions, message handlers, online state, attachment requests
internal/attach          attachment listener and upload sessions
internal/ftp             FTP receiver for card uploads
internal/pull            card windows this gateway ordered
internal/upload          HTTP upload listener (Jimi)
internal/rawlog          the log of what was not understood
internal/sink            queue, batching, signing, retries, spool
internal/api             control API and commands
internal/live            JT/T 1078 listener, HLS segmenting, session recording
internal/media           file store: local directory or S3
internal/config          every environment variable
```

## Testing

```bash
go test ./...
go test -race ./...
go test -run XXX -bench . -benchmem ./internal/decode/ ./internal/sink/
```

The package root holds the end-to-end tests: a camera over a real socket from registration to a
signed batch at the platform, a card upload over FTP, and a replay of a captured 苏标 attachment
upload whose packets arrive out of order. Protocol tests, including conformance against
`go-jt808`, run in the [`jt808`](https://github.com/assettrackhq/jt808) repository.

## Capacity

`cmd/loadgen` runs N real terminals that register, authenticate and report `0x0200`. Gateway and
generator on one Apple M4:

| cameras | interval | messages/s | gateway RSS | CPU |
|---|---|---|---|---|
| 1 000 | 5 s | 198 | 31 MB | 2.5% of a core |
| 5 000 | 5 s | 992 | 104 MB | 7.2% |
| 10 000 | 5 s | 1 984 | 176 MB | 11% |
| 10 000 | 1 s | 9 997 | 245 MB | 27.5% |

```bash
ulimit -n 30000
go run ./cmd/loadgen -n 10000 -addr 127.0.0.1:8808 -every 5s -ramp 25s -dur 60s
```

Limits before CPU: the open file limit (1024 by default on Linux), memory at 17–24 KB per session,
and attachments, which are assembled in memory one connection each.
