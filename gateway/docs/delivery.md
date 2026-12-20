# What reaches the platform

A batch the platform receives:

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
      "params": { "position.valid": true, "jt808.alarm": 0, "jt808.status": 3,
        "jt808.0x01": 1000397, "jt808.0x30": 23 } }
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

Everything the gateway sends on is UTC. A JT/T 808 time carries no zone (`YYMMDDhhmmss`) and the
standard fixes it at GMT+8, but a camera runs on whatever its installer set. On connect the gateway
asks every camera its zone with a `0x8300` carrying `*getinfo#system*` (urgent flag only); the
camera answers in a `0x6006` whose `GMT:` field states `<sign><hours>:<minutes>` and whose `RTC:`
field states its clock. The gateway holds that connection's first time-bearing reports (`0x0200`,
`0x0704`) for 5 s, releasing them when the answer arrives, the timer expires, or the connection
closes, then reads them in the zone the camera states. A pushed file (`0x0801`) is not held: its
`0x8800` acknowledgement must go out at once or the camera resends it. The gateway takes the `GMT`
offset only when the camera's `RTC`, read as UTC, is within 2 min of the gateway's clock plus that
offset; otherwise it logs that the zone does not match the camera's clock and does not declare it,
because a camera whose clock runs on UTC while its zone moves only the watermark would otherwise
state a zone its clock does not follow. A camera that states its zone in BSJ's item `0x0131` in the
`0xEB` block (Device Timezone Status: the hour east of UTC as a signed byte, then minutes, then a
flag; flag 1 means the clock itself runs on UTC and the zone only moves the video watermark) has
that zone declared too, the last statement winning; it dates the report that carries it and every
one after. No zone is worked out from when reports arrive: a late report or a clock changed on the
camera would shift every time after it, and nothing would show it.

A camera that states no usable zone (neither a `0x6006` `GMT` agreeing with its clock nor
`0x0131`) is read in `FS_DEVICE_TZ`. Set every such camera's clock to the same zone and
`FS_DEVICE_TZ` to it, UTC being the simplest. A backlog (`0x0704`), uploaded files and alarm clocks
are read in the camera's zone, and a card search, playback, pull or frame window goes out from UTC
into it. Declared zones are kept in `FS_CLOCKS_FILE`, so a restart starts from them.

A camera that asks the time (`0x0004`, JT/T 808-2019) is answered with UTC in `0x8004`, not with a
general reply.

The `0x0131` layout is from BSJ's "JT808 Additional Information Item Protocol", a vendor document not
published with this repository.


## Delivery when the platform is down

A batch the platform does not accept is written to `FS_SPOOL_DIR` after one attempt, so the
delivery loop keeps going. It is tried again after about a second, then at doubling intervals up
to thirty seconds while the outage lasts, and at startup; oldest first, and the first failure
stops the round. Items the in-memory queue has no room for go to the spool too (`spilled` on
`GET /healthz`); they are dropped (`dropped`) only when the spool is off or the disk refuses.
Batches are idempotent per item, so retries are safe in any order. The spool is capped by
`FS_SPOOL_MAX_MB` and drops the oldest batch when full. `GET /healthz` shows the number waiting
as `waiting`.

A 401 or a 403 most often means the platform does not take this gateway's signature: either
`FS_INGEST_SECRET` is not the server's, or the gateway's clock is far off. Those batches are spooled
and retried like any other, so nothing is lost once that is fixed, and `denied` on `GET /healthz`
counts every such answer, replays included, which tells it apart from a platform that is down.

The platform answering `400`, `413` or `422` means it read the batch and will never take it: the
batch is set aside as `*.rejected` and replay moves on. Any other failing status, `401`, `403`,
`404` and `409` included, is retried like an outage.

Vehicle mapping, reverse geocoding, review status, retention and signed links are the platform's.

## Data usage

The gateway counts the bytes each device's socket moves, in both directions and on every listener,
per UTC day. The running total for the day goes to the platform as `usage` lines, so the platform
can show what a SIM spends against its data plan. Totals are kept next to the spool and survive a
restart.
