# Control API

Every route takes `Authorization: Bearer $FS_GATEWAY_TOKEN`. Every command route but `/command` speaks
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
profiles), `GET /v1/devices` (every connected device, whatever it speaks: `ident`, `protocol` (`jt808`, `teltonika`
or `howen`), `since`, `lastSeen`, `version` when the device names one, and the `positions` and `events`
counted this session), `GET /v1/knocking` (cameras dialling in that no
vehicle has claimed yet) and `GET /v1/unknown` (the raw log; `overflow` counts what arrived after it held 1024 kinds).

## Refusals

Every answer that is not a success is `{"error":"…","code":"…"}`, with the device's `ident` when the
route names one and `allowed` when the request asked for something outside a list. `error` is a
sentence for a person; `code` is what a caller branches on, and the list below is the whole of it,
kept in `internal/api/testdata/error-codes.json` for a client to test against.

| Code | Status | Means | Worth asking again |
|---|---|---|---|
| `invalid` | 400 | the request cannot be read or names something out of range | no |
| `unauthorized` | 401 | the bearer token is missing or wrong | once the token matches |
| `not_connected` | 409 | the camera has no session to this gateway | when it dials in |
| `no_answer` | 504 | the order went out and nothing came back in time, or the caller hung up | yes |
| `refused` | 409, 502 | the camera heard the order and declined it | a playback, a few times; a command, no |
| `unsupported` | 409 | the camera's protocol has no such order | no |
| `busy` | 409, 429 | something already running on the camera excludes this | later |
| `not_found` | 404 | the camera had nothing for it, or nothing is streaming to record | no |
| `unavailable` | 503 | this gateway runs without the part the request needs | no |
| `failed` | 502 | anything else between the gateway and the camera | yes |

## Commands for any device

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
