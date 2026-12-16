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
| `1078` | JT/T 1078 live video and playback | on |
| `8821` | FTP uploads from the card | on once `FS_FTP_PUBLIC_HOST` is set |
| `5027` | Teltonika trackers (Codec 8, 8 Extended, 16, 12) | on |
| `FS_HOWEN_ADDR` | Howen recorders | off |
| `FS_UPLOAD_ADDR` | HTTP uploads from Jimi cameras | off |
| `8080` | the control API, for the platform only | on |

Each protocol lives in its own Apache-2.0 module with no dependencies:
[`jt808`](https://github.com/assettrackhq/jt808) (frames, messages, positions, 苏标, sessions,
attachments and the 1078 stream), [`teltonika`](https://github.com/assettrackhq/teltonika) and
[`howen`](https://github.com/assettrackhq/howen). The gateway has no other dependency.

## Who the gateway lets in

The device ports have to be reachable from any mobile network, so they are guarded by one
allowlist of device numbers (a JT/T 808 terminal number, a Teltonika IMEI, a Howen device number),
given directly or as a file:

```bash
FS_ALLOW_IDENTS=869951030000001,869951030000002
FS_ALLOW_FILE=/srv/fleetsight/cameras.txt   # one number per line, # starts a comment
```

The file is reread when it changes, so a new camera needs no restart. A file that cannot be read
keeps the previous list. An empty list accepts everyone and says so in the log at startup: use it
on a test bench only.

A camera not on the list is answered with `0x8100` result 3 ("no such terminal") before the socket
closes, so the installer sees the reason on the camera. A camera that reports without registering
is closed on its first message. A Teltonika tracker not on the list gets `0x00` to its IMEI, which
the protocol defines as a refusal; a Howen recorder has no refusal in its protocol, so its socket
is closed. Every refused number is listed at `GET /v1/knocking`, which is how the platform offers
a new device to be claimed.

All listeners share the connection gate: `FS_MAX_CONNS`, `FS_MAX_CONNS_PER_IP`,
`FS_PREAUTH_TIMEOUT_SECONDS` and `FS_SESSION_IDLE_MINUTES` apply to each of them.

## Messages

| Direction | Messages |
|---|---|
| Up | `0x0100` registration, `0x0102` authentication, `0x0002` heartbeat, `0x0200` position, `0x0704` batch upload of offline data, `0x0104` parameters answer, `0x0800`/`0x0801` file from the device, `0x0805` capture answer, `0x1205` recordings on the card, `0x1206` upload result, `0x1003` |
| Down | `0x9101` live video and talk, `0x9102` stop, `0x9201` playback, `0x9205` query the card, `0x9206` upload a window over FTP, `0x9208` request alarm attachments, `0x8103`/`0x8104`/`0x8106` parameters, `0x8105` device control, `0x8300` text to the cabin, `0x8800` file acknowledgement, `0x8801` snapshot on demand, `0x9301`–`0x9306` PTZ |
| Attachments | `0x1210` alarm file list, `0x1211` file, stream `30 31 63 64`, `0x1212` completion, resending of missed segments |

### Alarms and product events

| Source | Code | Event type |
|---|---|---|
| 苏标 `0x64` (ADAS) | 0x01 / 0x02 / 0x03 / 0x04 | `forward_collision`, `lane_departure`, `tailgating`, `pedestrian` |
| 苏标 `0x65` (DMS) | 0x01 / 0x02 / 0x03 / 0x04 / 0x05 / 0x13 | `fatigue`, `phone_use`, `smoking`, `distraction`, `no_driver`, `lens_blocked` (0x13 is outside the standard; field cameras raise it for a covered cab lens) |
| 苏标 `0x67` (BSD) | 0x01–0x03 | `blind_spot` |
| 苏标 `0x70` (harsh driving) | 0x01 / 0x02 / 0x03 | `harsh_accel`, `harsh_brake`, `harsh_corner` |
| 苏标, any other code | by extension | `road_alert` (0x64), `cabin_alert` (0x65), `blind_spot` (0x67), `harsh_driving` (0x70), with the raw code in `detail.code` |
| JT/T 1078 `0x16` | channel mask | `camera_obstructed` (one event per channel, at most once a minute) |
| JT/T 808 alarm bit | 0 / 29 | `sos`, `collision`, on the rising edge only, so a held button does not flood the queue |
| Streamax bus `0x15` | fatigue level above 0 | `fatigue`; any other behaviour goes to the journal |
| Jimi `0xE8` | alarm code | `sos`, `harsh_accel`, `harsh_brake`, `harsh_corner`, `collision`, `lane_departure`, `overspeed`, `tow`, `geofence_enter`, `geofence_exit`, `door`, `power_cut`, `low_battery`, `low_power`, `device_fault`, `vibration`, `ignition_on`, `ignition_off`; a code with no meaning goes to the journal |
| Vendor dialect file | per `gateway/dialects/*.json` | the `type` or `codes` the file names |

A 苏标 code with no type of its own is not dropped: dropping it would also drop the files the camera
keeps for it, which it sends only when the alarm is answered. It becomes the extension's generic
type above, for example frequent lane changes (0x64/0x05), hands off the wheel (0x65/0x06) or
driver change (0x65/0x11). Tyre pressure (0x66) has no type and is dropped. The end marker of an
alarm that lasts is not a second event.

Every type name above is one in the contract's catalog (`packages/contract/fixtures/event-types.json`):
`internal/decode/event_types_test.go` reads the decoders' own tables and every dialect file under
`gateway/dialects/` and fails on a name the catalog lacks.

Neither JT/T 808 nor 苏标 carries a confidence score, so `confidence` is always `null`. Base 苏标 has
no seatbelt alarm; it comes from a vendor dialect.

Every item carries an idempotency `key`: the same alarm delivered twice has the same key.

### Windows from the card

`0x9206` tells the camera to upload part of its recording over FTP. The gateway runs the FTP
receiver itself.

1. The platform calls `POST /v1/devices/{ident}/sd/upload` with a `requestId`, the window, the
   channel and the stream. Unless the platform names another server, the gateway sends its own
   receiver address and puts the `requestId` in the path, so the camera uploads into
   `/<requestId>/`.
2. The command does not wait for `0x1206`, which arrives minutes later when the upload ends. Its
   answer confirms the order and carries the serial number `0x1206` is matched by.
3. The start of the upload is published as `Media` with status `uploading`, the end as `ready` with
   the real size. The `requestId` travels with it, so the platform can match the file even after a
   gateway restart.
4. `0x1206` is sent to the platform as its own batch line (`uploads`), so a camera's refusal does
   not leave the request waiting for a timeout.

The upload takes the substream unless the platform asks for the main one, and video unless it asks
for audio. `"when": "now"` (the default) lets the camera upload over any network; `"wifi"` holds the
upload until it reaches WiFi or a wired network, so no mobile data is spent.

### Storage

Files are stored under `<ident>/<date>/<name>`, so a retention rule deletes whole days. With
`FS_S3_BUCKET` set the same key becomes an object in S3-compatible storage and the gateway's disk
holds nothing that matters.

The S3 client is built in (SigV4, tested against botocore's signatures). Files smaller than one part
go as a single `PUT`; card windows go multipart in 8 MB parts, which is also the memory ceiling per
upload. A failed part is retried three times on 500, 503 and 429, never on 403, and a failed upload
is aborted so its parts are not billed. A `complete` that answers `200` with an `<Error>` body
counts as a failure.

### Recording a live session

`POST /v1/devices/{ident}/record` starts and stops recording what the camera is already streaming;
nothing is sent to the camera. A second ffmpeg writes the same frames into one fragmented MP4
(`+frag_keyframe+empty_moov`) starting at the nearest keyframe. If the camera hangs up mid-recording,
the file is still closed and stored.

### What the gateway does not understand

An unknown message, a `0x0200` addition no standard, dialect or profile recognises, or a body that
does not parse goes into the raw log (`internal/rawlog`): kind (`message`, `addition`,
`unreadable`), number, ident and the bytes in hex. The first five cases of each kind are kept in
full, then only counted; bodies over 512 bytes are truncated with the real length kept.

```bash
curl -H "Authorization: Bearer $FS_API_TOKEN" http://127.0.0.1:8080/v1/unknown
```

Messages the session layer answers itself and answers to pending commands are not logged.

### Dialects

Vendor additions that are a flat record (an addition number, a subtype byte, a level byte) are
described in a JSON file rather than in code:

```bash
FS_DIALECT_FILE=dialects/bsj.json ./fleetsight-gateway
```

The format is in [`dialects/README.md`](dialects/README.md). A code missing from the file stays
unrecognised and goes to the raw log. The gateway refuses to start with a broken file.

### Vendor profiles

A profile is a reading that cannot apply to every camera: the vendor reuses numbers the standard
already assigns (Streamax), or nests subtypes and scaled values the JSON format cannot describe
(Jimi). The model is not on the wire, so a profile is assigned by device number:

```bash
# one list per profile, separated by ;
FS_PROFILE_IDENTS=jimi=358001,358002;streamax-bus=2080229926
FS_PROFILE_FILE=jimi=/srv/fleetsight/jimi.txt;streamax-bus=/srv/fleetsight/buses.txt
# every camera no list names
FS_PROFILE_DEFAULT=jimi
```

- A camera no list names is read as plain 808, 1078 and T/JSATL12.
- A list beats `FS_PROFILE_DEFAULT`.
- An unknown profile name stops the gateway at startup with the list of known ones.
- A profile with neither numbers nor a file is skipped, since an empty list would match every camera.
- `GET /healthz` and the `profiles` line in the startup log show what is assigned.
- `FS_BUS_IDENTS` and `FS_BUS_FILE` are accepted as aliases for the `streamax-bus` list.

Adding a vendor takes three places: a package in
[`jt808`](https://github.com/assettrackhq/jt808) that reads the bytes, a file next to
`internal/decode/profile.go` that maps them onto the contract, and a row in its `Profiles` table.

#### `streamax-bus`

Streamax bus firmware uses additions `0x14`–`0x17`, which JT/T 1078 assigns to video faults:

| Addition | JT/T 1078 | Streamax bus | Distinguishable on the wire |
| --- | --- | --- | --- |
| `0x14` | video fault word, 4 bytes | video alarm word, 4 bytes | no |
| `0x15` | channels without signal, 4 bytes | abnormal behaviour and fatigue, 2 bytes | by length |
| `0x16` | obstructed channels, 4 bytes | route code, 4 bytes | no |
| `0x17` | storage faults, 2 bytes | work type, 1 byte | by length |

For a named camera `0x16` is the route, `0x17` the work type (17 states such as `outbound`,
`parked`, `refuelling`) and `0xE4` the speed limit in force; all three go into the events'
`detail`. `0x15` with fatigue set becomes a `fatigue` event (source `streamax/0x15`); `0x14`, and
`0x15` without fatigue, go to the raw log.

#### `jimi`

Jimi IoT (Concox) cameras put everything vendor-specific into addition `0xE8`, whose first two bytes
say what it holds:

| First two bytes | Content | Destination |
| --- | --- | --- |
| `0x2002` | send mode, stored-report flag | not used |
| `0x2003` | battery, signal level, vehicle voltage | parameters: `battery.voltage`, `external.powersource.voltage`, `gsm.signal.level` |
| `0x2005` | optional device status fields | parameters, only the fields present |
| anything else | an alarm code without payload | a product event, or the raw log |

Codes with the same meaning (`0x0401`/`0x0413`, harsh braking) map to one event. Codes the product
has no type for (`0x0C05`, general alarm) go to the raw log.

Jimi cameras send photos and clips as multipart HTTP posts, which a separate listener receives:

```bash
FS_UPLOAD_ADDR=0.0.0.0:8810 FS_UPLOAD_MAX_MB=256 ./fleetsight-gateway
```

It accepts only cameras on the allowlist and answers `404` to any other number. Files are stored
like any other media (`event_clip` for video, `snapshot` for photos), and the same file delivered
twice has the same `key`.

### Delivery when the platform is down

A batch the platform does not accept is written to `FS_SPOOL_DIR` after one attempt, so the
delivery loop keeps going. It is tried again after about a second, then at doubling intervals up
to thirty seconds while the outage lasts, and at startup; oldest first, and the first failure
stops the round. Items the in-memory queue has no room for go to the spool too (`spilled` on
`GET /healthz`); they are dropped (`dropped`) only when the spool is off or the disk refuses.
Batches are idempotent per item, so retries are safe in any order. The spool is capped by
`FS_SPOOL_MAX_MB` and drops the oldest batch when full. `GET /healthz` shows the number waiting
as `waiting`.

The platform answering `400`, `413` or `422` means it read the batch and will never take it: the
batch is set aside as `*.rejected` and replay moves on. Any other failing status, `401`, `403`,
`404` and `409` included, is retried like an outage.

Vehicle mapping, reverse geocoding, review status, retention and signed links are the platform's.

### Data usage

The gateway counts the bytes each device's socket moves, in both directions and on every listener,
per UTC day. The running total for the day goes to the platform as `usage` lines, so the platform
can show what a SIM spends against its data plan. Totals are kept next to the spool and survive a
restart.

## Teltonika trackers

Trackers connect on `FS_TELTONIKA_ADDR` (`0.0.0.0:5027`) over TCP. The tracker sends its IMEI, the gateway accepts it if the allowlist does, and
every AVL packet after that is acknowledged with its record count. A packet with one record is a
`live` position, a packet with several is a `batch` of records the tracker stored while offline.

Each record becomes one position. Record timestamps are UTC by the protocol, so no clock learning
applies. Known IO elements get FleetSight parameter names (`internal/teltonika/mapping/table.go`):
ignition, movement, external and battery voltage, mileage, GSM signal and cell, SIM ICCID, iButton,
trip and idle state, and the CAN fuel, RPM and mileage values.
An IO element the table does not name is kept as `teltonika.<id>`, so nothing a tracker sends is
lost. A fix is invalid when the record has no satellites or no coordinates, or IO 69 (GNSS status)
is 2.

The record's event IO becomes a product event:

| Event IO | Value | Event type |
|---|---|---|
| priority 2 (panic) | any | `sos` |
| 239 ignition | 1 / 0 | `ignition_on`, `ignition_off` |
| 247 crash detection | not 0 | `collision` |
| 253 green driving | 1 / 2 / 3 | `harsh_accel`, `harsh_brake`, `harsh_corner`, with IO 254 in `detail.value` |
| 255 overspeeding | any | `overspeed`, with the speed in `detail.speed` |
| 252 unplug | 1 | `power_cut` |
| 246 towing | 1 | `tow` |
| 249 jamming | 1 | `device_fault` with `detail.reason: "jamming"` |

Commands go to the tracker as Codec 12 text through the neutral `/command` route; see
[Commands for any device](#commands-for-any-device).

## Howen recorders

Howen recorders that speak their own H-protocol rather than JT/T 808 connect on `FS_HOWEN_ADDR`,
which is empty, and so closed, by default. The recorder registers with its device number, the
gateway checks the allowlist, answers the registration and subscribes it to status and alarms;
nothing but heartbeats arrives until that subscription is sent.

Status frames become positions and device health. The recorder's clock is read in `FS_DEVICE_TZ`;
its offset is not learned the way a JT/T 808 camera's is. Alarms become product events, placed at the last position the
recorder reported, since an alarm carries none the gateway reads. The alarm codes are those of
H-protocol V2.6 (`internal/decode/howen_alarm.go`): emergency, overspeed, harsh driving, door,
storage and GPS faults, fatigue, ignition, towing, and the ADAS, DMS and BSD alarms
(`lane_departure`, `forward_collision`, `tailgating`, `pedestrian`, `phone_use`, `smoking`,
`distraction`, `lens_blocked`, `no_seatbelt`, `no_driver`, `blind_spot`). A frame before
registration, or one that does not parse, goes to the raw log.

A Howen recorder that speaks JT/T 808 connects on the 808 port like any other camera.

## Running

```bash
FS_WEBHOOK_URL=http://127.0.0.1:5181/v1/ingest FS_WEBHOOK_SECRET=secret \
FS_JT808_ADDR=127.0.0.1:8808 FS_ATTACH_ADDR=127.0.0.1:8809 FS_API_TOKEN=token \
go run ./cmd/fleetsight-gateway
```

A simulated camera for working without hardware:

```bash
go run ./cmd/fake-camera -addr 127.0.0.1:8808 -every 2s -alarm-every 3
```

It registers, drives a loop, raises ADAS and DMS alarms, answers commands, acknowledges `0x9208`
and streams H.264 on `0x9101`. A simulated Teltonika tracker comes with the protocol module:

```bash
go run github.com/assettrackhq/teltonika/cmd/fake-tracker -addr 127.0.0.1:5027 -imei 356307042441013
```

It logs in, sends AVL records and answers Codec 12 commands. A batch the platform receives:

```json
{
  "gateway": "fleetsight-gateway/0.2",
  "sentAt": "2026-09-19T18:31:01.151186+02:00",
  "positions": [
    { "ident": "869951030000001", "timestamp": "2026-09-19T16:31:00Z",
      "receivedAt": "2026-09-19T18:31:00.556388+02:00",
      "position.latitude": 59.3343, "position.longitude": 18.08592, "position.altitude": 120,
      "position.speed": 61.4, "position.direction": 290, "position.satellites": 11,
      "kind": "live",
      "params": { "position.valid": true, "engine.ignition.status": true,
        "vehicle.mileage": 100039.7, "gsm.signal.level": 23,
        "alarm.bitmask": 0, "status.bitmask": 3, "door.lock.status": false } }
  ],
  "events": [
    { "key": "869951030000001:0000001-20260920003100-01", "ident": "869951030000001",
      "type": "pedestrian", "severity": 5, "occurredAt": "2026-09-19T16:31:00Z",
      "receivedAt": "2026-09-19T18:31:00.556388+02:00", "confidence": null,
      "lat": 59.3343, "lon": 18.08592, "speedKmh": 61.4,
      "alarmNo": "0000001-20260920003100-01", "source": "jsatl12/0x64",
      "detail": { "alarmLevel": 1, "headway100ms": 5 } }
  ]
}
```

Everything the gateway sends on is UTC. JT/T 808 fixes device clocks at GMT+8, but a camera runs on
whatever its installer set: local time, UTC, the factory's zone. So the gateway learns each camera's
zone from its live reports: a live report arrives within seconds, fix or none, and the gap between
the camera's clock and the arrival, rounded to a quarter hour, is its offset. Three reports in a row
must agree before an offset is taken or changed, so the clock a camera sends just after it boots, or
a stray late report, moves nothing; a camera that moves to summer time is followed three reports
later. A backlog (`0x0704`) is read in the offset learned from the live reports. The same zone turns a
card search, a playback or a pull window from UTC into the camera's clock. Until a camera's offset is
learned, its clock is read in `FS_DEVICE_TZ`. Offsets are kept in `FS_CLOCKS_FILE`, so a restart starts
from them.

## Control API

Every route takes `Authorization: Bearer $FS_API_TOKEN`. Every command route but `/command` speaks
JT/T 808 to a camera. Commands are `POST` under
`/v1/devices/{ident}`; times are UTC and converted to the device clock.

```bash
curl -s -X POST -H "Authorization: Bearer token" -H 'Content-Type: application/json' \
  -d '{"channel":1,"audio":true}' http://127.0.0.1:8080/v1/devices/869951030000001/live

curl -s -X POST -H "Authorization: Bearer token" -H 'Content-Type: application/json' \
  -d '{"channel":1,"from":"2026-09-19T09:00:00Z","to":"2026-09-19T09:05:00Z"}' \
  http://127.0.0.1:8080/v1/devices/869951030000001/sd/list
```

```json
{"command":"0x9205 query resources","ident":"869951030000001","seq":16,
 "resources":[{"channel":1,"from":"2026-09-19T15:31:03Z","to":"2026-09-19T15:32:03Z",
 "sizeBytes":7340032,"stream":1,"storage":1}]}
```

| Path | Body | Sent to the camera |
|---|---|---|
| `/live` | `{"channel":1,"audio":true,"sub":true,"record":true}`, `{"channel":1,"stop":true}` | `0x9101`, or `0x9102` to stop; `record` starts a recording when the stream arrives |
| `/record` | `{"channel":1}`, `{"channel":1,"stop":true}` | nothing; records the stream already arriving |
| `/sd/list` | `{"channel":1,"from":"…","to":"…"}` | `0x9205` |
| `/sd/upload` | `{"requestId":"…","channel":1,"from":"…","to":"…","stream":"main","when":"wifi"}` | `0x9206`; `host`, `port`, `user`, `pass` and `path` name another FTP server |
| `/playback` | `{"channel":1,"from":"…","to":"…","record":true,"requestId":"…"}` | `0x9201`; streams the card's footage like live video, optionally recorded as the answer to a card pull |
| `/playback/stop` | `{"channel":1}` | `0x9202` |
| `/frame` | `{"channel":1,"at":"…"}` | `0x9201` for one second and a stop; answers with the first keyframe as a still |
| `/attachments` | `{"alarmNo":"…","terminalId":"…","time":"…","serial":1,"count":1}` | `0x9208` |
| `/talk` | `{"channel":1}`, `{"channel":1,"listen":true}`, `{"stop":true}` | `0x9101` stream type 2 (two-way) or 3 (listen), `0x9102` command 4 |
| `/photo` | `{"channel":1,"shots":1,"quality":5}` | `0x8801`; the answer's `mediaIds` are the files the camera sends next |
| `/params` | `{"params":[{"id":1,"word":30},{"id":19,"text":"gw.fleetsight.app"}]}` | `0x8103`; the width comes from the body, as the standard's table defines it per parameter |
| `/params/query` | `{"ids":[1,19]}` or `{}` | `0x8106` or `0x8104`; the answer's `params` carry `id`, `hex` and a readable `number`/`text` |
| `/reach` | none | `0x8106` for the heartbeat interval, one try within 5 s; always 200 with `{"state":"answered","rttMs":420,"heartbeatSeconds":60}`, `{"state":"silent"}` or `{"state":"not_connected"}` |
| `/control` | `{"action":"reboot"}` | `0x8105`; `upgrade`, `connect`, `shutdown`, `reboot`, `factory`, `offline`, `radioOff` |
| `/message` | `{"text":"Pull over at the next stop","speak":true}` | `0x8300` to the screen and speaker; the text is sent as given |
| `/ptz` | `{"command":"rotate","direction":"left","speed":128}` | `0x9301`–`0x9306`; `stop/up/down/left/right` for rotation, `in/out` and `on/off` for the rest |
| `/command` | `{"name":"reboot"}`, `{"name":"config.get","properties":{"keys":["1"]}}` | depends on the device; see below |

A snapshot arrives on the same socket as `0x0801`, is stored as
`<ident>/<date>/<ident>_<channel>_<id>.jpg`, published as `media` with `kind: "snapshot"` and
acknowledged with `0x8800` only; a general `0x8001` as well would make the camera resend.

Every command a route sends is written to the device log, the `log` rows of the next
batch: `command.sent`, then `command.answered` with `rttMs` or `command.failed` with `no_answer`,
`refused` or `not_connected`. Sessions add `session.opened` with the remote address and
`session.closed` with `by_device`, `idle_timeout`, `replaced`, `gateway_restart` or `error`.
Heartbeats and positions are traffic and are not logged.

Read-only routes: `GET /healthz` (device count, delivery counters including the spool's `waiting`,
profiles), `GET /v1/devices` (connected JT/T 808 cameras), `GET /v1/knocking` (cameras dialling in that no
vehicle has claimed yet) and `GET /v1/unknown` (the raw log).

### Commands for any device

`POST /v1/devices/{ident}/command` takes one neutral command and sends it to whichever listener
holds the device, so the platform needs no knowledge of the protocol. It waits up to five seconds
for the answer.

| Name | Properties | JT/T 808 | Teltonika (Codec 12) |
|---|---|---|---|
| `reboot` | none | `0x8105` reset | `cpureset` |
| `position.request` | none | `0x8201`, answered by `0x0201` | `getgps` |
| `config.get` | `{"keys":["1","19"]}` | `0x8106`; keys are parameter ids, decimal or `0x` hex | `getparam 1;19`; keys are decimal parameter ids |
| `config.set` | `{"values":{"11":"1"}}` | — | `setparam 11:1` |
| `output.set` | `{"index":1,"on":true}` | — | `setdigout 1`, with `?` for the outputs left as they are; index 1 to 4 |
| `custom` | `{"text":"getinfo"}` | — | the text as given |

The answer is `{"text":"…","rttMs":420}`: what the device said back, as it said it (a JT/T 808
parameter list as `0x0001:30;0x0013:gw.fleetsight.app`). A command the device does not take answers
`409` with `code: "unsupported"`, a device not connected `409` with `not_connected`, a refusal `409`
with `refused`, no answer in time `504` with `no_answer`, and properties that cannot be read `400`.

## Live video

After `0x9101` the camera opens a separate TCP connection to the media port and streams JT/T 1078
packets one way. Frames are reassembled from subpackages and piped into **ffmpeg with `-c:v copy`**,
which cuts them into one-second HLS segments under `FS_LIVE_DIR/<ident>/<channel>/index.m3u8`.
Video is never re-encoded; one channel costs about 17 MB and no measurable CPU.

- The stream starts at a keyframe; until one arrives the segmenter is not started.
- Audio is dropped: camera codecs (G.711A, ADPCM, G.726) would need transcoding.
- The 1078 header carries the last twelve digits of the device number, so two devices sharing them
  cannot be told apart; the gateway logs an error when that happens.
- The codec comes from the packet's payload type (98 H.264, 99 H.265). Other payloads are rejected
  with a log line. H.265 is passed through as is and plays in Safari, not in Chrome.
- Segments are timed by arrival (`-use_wallclock_as_timestamps`), since some cameras send a frozen
  timestamp.
- A second connection on a channel that is already streaming is ignored.

## Settings

A number that cannot be read, a port outside 1 to 65535, or a passive port range with one end or
`FROM` above `TO` stops the gateway at start and names the variable, instead of falling back to a
default. An empty `FS_WEBHOOK_SECRET` is allowed and logs a warning: batches then go unsigned.

| Variable | Default | Purpose |
|---|---|---|
| `FS_JT808_ADDR` | `0.0.0.0:8808` | JT/T 808 listener |
| `FS_TELTONIKA_ADDR` | `0.0.0.0:5027` | Teltonika tracker listener (TCP) |
| `FS_TELTONIKA_IO_FILE` | — | extra Teltonika IO rows, JSON; a bad file stops the gateway at start |
| `FS_HOWEN_ADDR` | — | Howen H-protocol listener; empty turns it off |
| `FS_ALLOW_IDENTS` / `FS_ALLOW_FILE` | — | the allowlist; empty accepts every camera |
| `FS_ATTACH_ADDR` / `FS_ATTACH_PORT` | `0.0.0.0:8809` / `8809` | attachment listener, and the port told to the camera |
| `FS_PUBLIC_HOST` | `127.0.0.1` | the host told to the camera in `0x9208`; behind NAT it differs from the listener |
| `FS_API_ADDR` / `FS_API_TOKEN` | `127.0.0.1:8080` | control API |
| `FS_WEBHOOK_URL` / `FS_WEBHOOK_SECRET` | — / — | where batches go and the signing secret (`X-FleetSight-Signature: sha256=…` over `timestamp.body`) |
| `FS_MEDIA_DIR` | `./media` | local file store, `<ident>/<date>/<name>` |
| `FS_S3_BUCKET` | — | empty keeps files on disk; set, files go to S3-compatible storage under the same key |
| `FS_S3_ENDPOINT` / `FS_S3_REGION` | — / `eu-central-1` | storage endpoint without the bucket, e.g. `https://fsn1.your-objectstorage.com` |
| `FS_S3_KEY` / `FS_S3_SECRET` | — | storage credentials |
| `FS_DEVICE_TZ` | `Asia/Shanghai` | zone a camera's clock is read in until its own is learned from its live reports |
| `FS_CLOCKS_FILE` | `<FS_MEDIA_DIR>/clocks.json` | each camera's learned clock offset, kept across restarts; empty keeps none |
| `FS_MEDIA_SERVER`, `FS_MEDIA_TCP_PORT` | `127.0.0.1`, `1078` | where the camera is told to send live video in `0x9101` |
| `FS_LIVE_ADDR` | `0.0.0.0:<FS_MEDIA_TCP_PORT>` | where live video is received |
| `FS_LIVE_DIR` | `<FS_MEDIA_DIR>/live` | HLS playlists and segments |
| `FS_FFMPEG` | `ffmpeg` | ffmpeg binary |
| `FS_LIVE_SEGMENT_SECONDS`, `FS_LIVE_KEEP` | `1`, `6` | segment length and how many are kept |
| `FS_FTP_ADDR` | `0.0.0.0:8821` | FTP receiver for card uploads |
| `FS_FTP_PUBLIC_HOST` / `FS_FTP_PUBLIC_PORT` | — / `8821` | the FTP address told to the camera in `0x9206`; empty turns the receiver off |
| `FS_FTP_USER` / `FS_FTP_PASS` | `fleetsight` / — | FTP login sent with the command; an empty password accepts anyone and warns at startup |
| `FS_FTP_PASSIVE_FROM` / `FS_FTP_PASSIVE_TO` | `0` / `0` | passive data port range; behind NAT, the forwarded ports |
| `FS_DIALECT_FILE` | — | dialect files, comma-separated; see [`dialects/`](dialects/) |
| `FS_PROFILE_IDENTS` / `FS_PROFILE_FILE` | — | vendor profile per device: `jimi=358001,358002;streamax-bus=2080229926`; empty turns profiles off |
| `FS_PROFILE_DEFAULT` | — | profile for every camera no list names |
| `FS_BUS_IDENTS` / `FS_BUS_FILE` | — | aliases for the `streamax-bus` list |
| `FS_UPLOAD_ADDR` / `FS_UPLOAD_MAX_MB` | — / `256` | HTTP upload listener (Jimi); empty keeps it closed |
| `FS_UPLOAD_READ_TIMEOUT_SECONDS` | `900` | how long one upload may take to arrive; a stalled body is cut at this |
| `FS_API_READ_TIMEOUT_SECONDS` / `FS_API_WRITE_TIMEOUT_SECONDS` | `30` / `120` | control API request limits; the write side outlasts a still-frame wait |
| `FS_HTTP_IDLE_TIMEOUT_SECONDS` | `120` | idle keep-alive connections on the API and upload listeners |
| `FS_RAW_LOG` | — | raw log file; empty keeps it in memory only, at `GET /v1/unknown` |
| `FS_SPOOL_DIR` / `FS_SPOOL_MAX_MB` | `<FS_MEDIA_DIR>/spool` / `512` | spool for undelivered batches; `0` MB turns it off |
| `FS_MAX_CONNS` / `FS_MAX_CONNS_PER_IP` | `10000` / `100` | sockets open on the camera port, in total and from one address, `0` removes the cap; cameras behind one carrier NAT share an address, so raise the second for a large fleet on one mobile network |
| `FS_PREAUTH_TIMEOUT_SECONDS` | `30` | a socket that has not sent a message from an allowed camera by then is closed |
| `FS_SESSION_IDLE_MINUTES` | `10` | a camera session that has sent nothing for this long, heartbeats included, is closed and reported offline |
| `FS_ACTIVITY_REPORT_SECONDS` | `60` | the least time between two reports of a connected camera's last traffic to the platform |
| `FS_QUEUE_SIZE`, `FS_BATCH_MAX`, `FS_BATCH_INTERVAL_MS` | `10000`, `200`, `1000` | delivery queue and batching |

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

## Known limitations

1. Batches waiting in memory are lost on a crash: up to `FS_BATCH_MAX` items or
   `FS_BATCH_INTERVAL_MS` of data. The spool covers only batches the platform rejected.
2. Attachment requests run on a pool of 16 workers with a queue of 512; requests beyond that are
   logged and not sent.
3. Clip duration is reported as 0; attachments do not carry it.
4. Text to the cabin is sent byte for byte; firmware that expects GBK needs the caller to encode it.
5. The BSJ dialect has no confirmed codes yet; [`dialects/bsj.example.json`](dialects/bsj.example.json)
   shows the format only.
6. Live video is TCP only, without audio; `FS_MEDIA_UDP_PORT` is sent as zero.
7. Live latency is that of HLS, about three seconds.
8. From the Streamax bus protocol only the `0x0200` additions are read; its own messages
   (`0x0B01`–`0x0B0D`) are not.
9. The Jimi layout and its HTTP upload response have not been checked against a live device.
10. Teltonika trackers connect over TCP only; a tracker set to UDP is not heard.
11. Howen recorders on the H-protocol send positions and alarms only: they take no commands and no
    video goes through the gateway.
12. A stopped gateway does not tell the platform its cameras went offline: they are still in their
    vehicles, and each reports online again when it reconnects.
