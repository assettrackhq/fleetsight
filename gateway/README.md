# FleetSight gateway

The service cameras and trackers connect to. It takes telemetry, AI events and video from
cameras over **JT/T 808, JT/T 1078 and T/JSATL12 (苏标)**, positions and IO from **Teltonika**
trackers, and status and alarms from **Howen** recorders on their own H-protocol. It normalises
all of them into one platform contract and delivers them to the server as signed batches at
`/v1/ingest`. The server sends commands back through the gateway's control API.

```
camera ───TCP 808/1078/苏标──► gateway ──HTTPS──► platform
tracker ──TCP Teltonika──────►   │
recorder ─TCP Howen──────────►   │
   │                             │
   ├── positions and alarms ─────┤ POST /v1/ingest  (positions, events, health, log, usage)
   ├── alarm attachments ────────┤ attachment port → storage → POST /v1/ingest (media)
   ├── windows from the card ────┤ FTP receiver → storage → POST /v1/ingest (media)
   └── live video ───────────────► JT/T 1078 port → ffmpeg → HLS
```

| Port | Devices | Default |
|---|---|---|
| `8808` | JT/T 808 and 苏标 cameras | on |
| `8809` | 苏标 alarm attachments | on |
| `8810` | Streamax N9M recorders | off unless `FS_N9M_ADDR` is set; on in compose |
| `1078` | JT/T 1078 live video and playback | on |
| `8821` | FTP uploads from the card | on once `FS_FTP_PUBLIC_HOST` is set |
| `5027` | Teltonika trackers (Codec 8, 8 Extended, 16, 12) | on |
| `FS_HOWEN_ADDR` | Howen recorders | off |
| `FS_UPLOAD_ADDR` | HTTP uploads from Jimi cameras | off |
| `8080` | the control API, for the platform only | on |

## Quick start

```bash
FS_INGEST_URL=http://127.0.0.1:5181/v1/ingest FS_INGEST_SECRET=secret \
FS_JT808_ADDR=127.0.0.1:8808 FS_ATTACH_ADDR=127.0.0.1:8809 FS_GATEWAY_TOKEN=token \
go run ./cmd/fleetsight-gateway
```

A simulated camera and a simulated Teltonika tracker, for working without hardware:

```bash
go run ./cmd/fake-camera -addr 127.0.0.1:8808 -every 2s -alarm-every 3
go run github.com/assettrackhq/teltonika/cmd/fake-tracker -addr 127.0.0.1:5027 -imei 356307042441013
```

## Docs

- [Who the gateway lets in](docs/admission.md): the allowlist, refusals, `/v1/knocking`
- [JT/T 808 cameras](docs/jt808.md): messages, alarms and product events, what is not understood
- [Dialects and vendor profiles](docs/profiles.md): vendor additions, Streamax bus, Jimi
- [Teltonika trackers](docs/teltonika.md): AVL records, IO elements, events
- [Howen recorders](docs/howen.md): status and alarms on the H-protocol
- [Video and files](docs/media.md): windows from the card, storage, live video
- [What reaches the platform](docs/delivery.md): the batch, the spool, data usage
- [Control API](docs/control-api.md): routes and commands for any device
- [Settings](docs/settings.md): every `FS_*` variable
- [Development](docs/development.md): simulated devices, layout, tests, capacity
- [Known limitations](docs/limitations.md)

Each protocol lives in its own Apache-2.0 module with no dependencies:
[`jt808`](https://github.com/assettrackhq/jt808), [`teltonika`](https://github.com/assettrackhq/teltonika)
and [`howen`](https://github.com/assettrackhq/howen). The gateway has no other dependency.
