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
