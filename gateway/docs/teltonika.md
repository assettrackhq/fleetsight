# Teltonika trackers

Trackers connect on `FS_TELTONIKA_ADDR` (`0.0.0.0:5027`) over TCP. The tracker sends its IMEI, the gateway accepts it if the allowlist does, and
every AVL packet after that is acknowledged with its record count. A packet with one record is a
`live` position, a packet with several is a `batch` of records the tracker stored while offline.

Each record becomes one position. Record timestamps are UTC by the protocol, so no camera zone
applies. Every IO element goes out as `teltonika.<id>` (the AVL id, decimal) with its value as sent:
1, 2 and 4-byte values as unsigned integers, 8-byte values and Codec 8E variable-length values as
hex. Nothing is renamed or scaled; sensors give the values meaning. A fix is invalid when the record
has no satellites or no coordinates, or IO 69 (GNSS status) is 2. A tracker named under the `fmc6xx`
profile (FMC640, FMC650) reads GNSS status from IO 71 instead, where only 3 is a fix.

The gateway refuses to start while `FS_TELTONIKA_IO_FILE` is set: IO names now live in sensors.
See [Devices](../../docs/devices.md#teltonika-codec-8-8e-16-12).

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
[Commands for any device](control-api.md#commands-for-any-device).
