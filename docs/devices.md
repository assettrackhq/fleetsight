# Devices

What a camera, a recorder or a tracker sends reaches the platform as a message of two parts: the
**standard** GNSS fix, the same for every device, and the device's own **parameters**. This page
lists what each protocol adapter in `gateway/` sends, and how a device is added.

## Names

A parameter is named `<protocol>.<native id>` and carries the value as the device sent it: the id
and the number are the ones the manufacturer's spec lists, so a user finds a parameter there. The
gateway renames nothing and rescales nothing. An integer of a known width is sent as that unsigned
integer; anything else (a variable-length value, an 8-byte Teltonika value, a JT/T 808 addition of
an unexpected length) is the bytes as lowercase hex. Nothing a device sent is dropped.

What a value means (ignition, mileage, signal, voltage, fuel, temperature) and its unit are the
work of sensors over these keys. Each protocol has a default sensor set (below).

## Standard

Every adapter produces these; a device that cannot is not supported.

| Name                                      | Standardised to | Note                                               |
| ----------------------------------------- | --------------- | -------------------------------------------------- |
| `timestamp`                               | UTC             | when the fix was taken, by the device clock        |
| `position.latitude`, `position.longitude` | degrees         | as reported, also when the fix is not valid        |
| `position.altitude`                       | m               |                                                    |
| `position.speed`                          | km/h            | from GNSS                                          |
| `position.direction`                      | degrees         |                                                    |
| `position.satellites`                     | count           | may be absent; never repeated among the parameters |

The gateway adds `ident` (which device) and `receivedAt` (when it took the message).

`position.valid` is a basic field every adapter sets. It travels among the parameters under that
reserved key, and is not a device parameter. The gateway sends an invalid fix as it came; the
server decides what it means: the unit does not move, no distance is added, the point is not drawn.
A message without `position.valid` counts as no fix. The server also refuses a fix at 0,0, outside
the globe or from the future, whatever the device said.

## JT/T 808, JT/T 1078, T/JSATL12

`gateway/internal/decode/params.go`. Ids are two lowercase hex digits.

| Source                          | Name                  | Value                                                                           |
| ------------------------------- | --------------------- | ------------------------------------------------------------------------------- |
| alarm word                      | `jt808.alarm`         | 32-bit unsigned integer; the bits that are set also travel by name in `alarms`  |
| status word                     | `jt808.status`        | 32-bit unsigned integer; bit 0 is ACC, bit 1 the fix                            |
| status bit 1 (positioned)       | `position.valid`      | boolean                                                                         |
| 0x01, 0x02, 0x03, 0x04          | `jt808.0x01` …        | unsigned integer of 4, 2, 2, 2 bytes; 0x01 is 0.1 km, 0x02 0.1 l, 0x03 0.1 km/h |
| 0x14, 0x15, 0x16 (1078)         | `jt808.0x14` …        | 4-byte unsigned integer                                                         |
| 0x17 (1078)                     | `jt808.0x17`          | 2-byte unsigned integer                                                         |
| 0x25, 0x2b                      | `jt808.0x25` …        | 4-byte unsigned integer; 0x2b holds AD1 in the high and AD0 in the low 16 bits  |
| 0x2a                            | `jt808.0x2a`          | 2-byte unsigned integer                                                         |
| 0x30                            | `jt808.0x30`          | 1-byte unsigned integer, as the modem grades it                                 |
| 0x31                            | `position.satellites` | the basic field only                                                            |
| 0xEB                            | `jt808.0xeb_0xNNNN`   | hex, one per vendor item, by the item's id                                      |
| any other id, or a wrong length | `jt808.0xNN`          | hex; this includes the T/JSATL12 alarms 0x64 to 0x67                            |

In a sensor formula `bit(x, n)` counts from 1, so ACC is `bit(jt808.status, 1)`.

### Profile `jimi`

Addition 0xE8 travels whole as `jt808.0xe8`, hex. A sub-type that parses also sends its fields as
sent, unscaled; one that does not goes to the journal.

| Name                       | Value                                                      |
| -------------------------- | ---------------------------------------------------------- |
| `jt808.0xe8_0x2003_1`      | 0x2003, charging when 1                                    |
| `jt808.0xe8_0x2003_2`      | 0x2003, battery bars                                       |
| `jt808.0xe8_0x2003_3`      | 0x2003, the cell in 0.01 V                                 |
| `jt808.0xe8_0x2003_4`      | 0x2003, signal, as the modem grades it                     |
| `jt808.0xe8_0x2003_5`      | 0x2003, the supply in 0.01 V                               |
| `jt808.0xe8_0x2005_0x0001` | 0x2005 item, the cell in 0.01 V                            |
| `jt808.0xe8_0x2005_0x0003` | 0x2005 item, the cell in %                                 |
| `jt808.0xe8_0x2005_0x0005` | 0x2005 item, the SIM's ICCID, hex                          |
| `jt808.0xe8_0x2005_0x2001` | 0x2005 item, the supply in 0.1 V                           |
| `jt808.0xe8_0x2005_0xNNNN` | any other 0x2005 item: an integer up to 4 bytes, hex above |

### Profile `streamax-bus`

The profile reuses 0x14 to 0x17 for other things than JT/T 1078 does, so on a device it names
those ids are hex whatever their length:

| Source | Name         | What the bytes are                                  |
| ------ | ------------ | --------------------------------------------------- |
| 0x14   | `jt808.0x14` | a word of video alarm flags with no published table |
| 0x15   | `jt808.0x15` | the driving exception and the fatigue level         |
| 0x16   | `jt808.0x16` | the route the bus is working                        |
| 0x17   | `jt808.0x17` | what the bus is doing on it                         |
| 0xE4   | `jt808.0xe4` | the speed limit in force, in 0.1 km/h               |

## Howen H-protocol

Howen recorders that speak their own protocol rather than JT/T 808 connect to `FS_HOWEN_ADDR`,
which is off until it is set. The recorder's device number is its ident, and the same allowlist
as JT/T 808 decides which recorders are let in. The gateway subscribes every recorder to all the
status and alarm blocks the protocol defines. Video, file pulls and commands are not carried
over this protocol yet.

The protocol numbers no fields, so a parameter is named `howen.<block>.<field>` after the V2.6
blocks, in the frame's own units.

| Source              | Name                                               | Value                  |
| ------------------- | -------------------------------------------------- | ---------------------- |
| location, fix       | `position.valid`                                   | boolean                |
| location, accuracy  | `howen.location.accuracy`                          | as sent                |
| basic, ACC          | `howen.basic.acc`                                  | boolean                |
| basic, brake        | `howen.basic.brake`                                | boolean                |
| basic, indicators   | `howen.basic.turn_left`, `howen.basic.turn_right`  | boolean                |
| basic, reverse      | `howen.basic.reverse`                              | boolean                |
| basic, doors        | `howen.basic.doors`                                | bit per open door      |
| statistics, mileage | `howen.statistics.total`, `howen.statistics.today` | m                      |
| network, signal     | `howen.network.signal`                             | 1 to 10; absent when 0 |

A disk the recorder calls abnormal sets the SD card to failing; a full disk is not a fault,
because a recorder overwrites its oldest footage by design.

Alarms become events by their event code, and for codes 4 (inputs) and 30 (driver and road
assistance) by the sub-code as well:

| Code            | Event                         | Code                | Event                |
| --------------- | ----------------------------- | ------------------- | -------------------- |
| 3               | `lens_blocked`                | 20                  | `device_fault` (GPS) |
| 5               | `sos`                         | 24                  | `harsh_accel`        |
| 7               | `overspeed`                   | 25                  | `harsh_brake`        |
| 12              | `harsh_driving`               | 31                  | `ignition_on`        |
| 15              | `door`                        | 37                  | `tow`                |
| 16              | `device_fault` (storage)      | 4_1                 | `sos` (panic input)  |
| 17              | `fatigue`                     | 4_2 to 4_4          | `door`               |
| 19              | `ignition_off` (abnormal ACC) | 30_2                | `lane_departure`     |
| 30_4            | `pedestrian`                  | 30_17               | `forward_collision`  |
| 30_18           | `tailgating`                  | 30_33, 30_65, 30_66 | `fatigue`            |
| 30_34           | `phone_use`                   | 30_35               | `smoking`            |
| 30_67           | `lens_blocked`                | 30_68               | `distraction`        |
| 30_69           | `no_seatbelt`                 | 30_70               | `no_driver`          |
| 30_96 to 30_101 | `blind_spot`                  |                     |                      |

An alarm takes the recorder's last reported position. Its end is not sent on: the start already
carried everything. A code without a row here is kept in the gateway's raw journal with its JSON.

## Teltonika (Codec 8, 8E, 16, 12)

`gateway/internal/teltonika/` and `gateway/internal/teltonika/mapping/`, over the wire library at
`github.com/assettrackhq/teltonika`. Trackers connect by TCP to `FS_TELTONIKA_ADDR`, default
`0.0.0.0:5027`. A tracker opens the connection with its IMEI: an allowed IMEI is answered with
`0x01` and AVL packets follow; any other IMEI is answered with `0x00`, the connection closes and the
IMEI goes on the knocking list. The allowlist, pre-auth gate, connection meter and raw log are the
ones JT/T 808 uses.

Codec 8, 8E and 16 carry the AVL records; Codec 16 ids are two bytes wide. A packet with one record
is `live`; one with several is `batch`. The gateway acknowledges the record count, in four bytes,
once every record has reached the sink, so a record stays on the device's flash until then. A bad
CRC or a mismatched record count gets no acknowledgement and the device resends. Record time is UTC
milliseconds, so `FS_DEVICE_TZ` does not apply.

`position.valid` is true when the fix has satellites, the latitude is not `0x7FFFFFFF` and IO 69 is
not `2` (no fix). Every IO goes out as `teltonika.<id>`, the AVL id in decimal, as sent: an IO of
1, 2 or 4 bytes is that unsigned integer, an 8-byte IO (iButton, ICCID) is 16 hex digits, and a
variable-length value from Codec 8E is hex. Signed values (temperatures) and scaled ones (mV, m)
stay as the spec lists them; a sensor reads them. The FS_TELTONIKA_IO_FILE setting is gone, and
the gateway refuses to start while it is set.

An FMC640 or FMC650 is named under the `fmc6xx` profile in `FS_PROFILE_IDENTS` or
`FS_PROFILE_FILE`, as the 808 profiles are (`FS_PROFILE_IDENTS=fmc6xx=356307042441013`). It
reads GNSS status from IO 71 and counts a fix when it is `3`; every other tracker reads IO 69.

A record with priority 2 raises `sos`. When the record's event IO is set, it raises an event from
these ids:

| Event IO | Event                                                        |
| -------- | ------------------------------------------------------------ |
| 239      | `ignition_on` when 1, `ignition_off` otherwise               |
| 246      | `tow` when 1                                                 |
| 247      | `collision`, any non-zero value in `detail`                  |
| 249      | `device_fault`, with `detail.reason = jamming` when 1        |
| 252      | `power_cut` when 1                                           |
| 253      | `harsh_accel`, `harsh_brake` or `harsh_corner` for 1, 2 or 3 |
| 255      | `overspeed`, the speed in `detail`                           |

Commands are queued by the server and sent over Codec 12 when the unit is connected, oldest first
and one at a time. A queued command waits as long as the unit stays away. At most 10 wait for one
unit (`FS_COMMAND_WAITING`): one more removes the oldest waiting, with the reason `queue full`. A
queued command can be withdrawn (`cancelled`), and API keys cannot send commands.

| Command                  | What it does                               | Who may send       |
| ------------------------ | ------------------------------------------ | ------------------ |
| `output.set {index, on}` | sets digital output 1 to 4 (`setdigout`)   | owner              |
| `config.get {keys}`      | reads decimal parameter keys (`getparam`)  | owner and operator |
| `config.set {values}`    | writes decimal parameter keys (`setparam`) | owner              |
| `reboot`                 | restarts the tracker (`cpureset`)          | owner and operator |
| `position.request`       | asks for an immediate fix (`getgps`)       | owner and operator |
| `custom {text}`          | sends raw command text                     | owner              |

The server seeds five templates with every organisation, over the raw keys with the scaling as
formulas. FMB920 gives Ignition (`teltonika.239 != 0`), Mileage (`teltonika.16 * 0.001`, km),
Power and Battery (`teltonika.66`, `teltonika.67`, ×0.001 to V) and Signal (`teltonika.21`); FMB130
and FMC130 add Input 1 (`teltonika.1`) and Temperature (`teltonika.72`, signed, ×0.1 to °C). EH26
gives Ignition (`bit(jt808.status, 1)`), Mileage (`jt808.0x01 / 10`), Storage (`jt808.0x17`) and
Signal (`jt808.0x30`). Streamax N9M gives Ignition (`engine.ignition.status`), Signal
(`gsm.signal.level`), Power (`external.powersource.voltage / 100`, V), the alarm states GPS failure
(`gnss.failure.alarm`), Power off (`shutdown.alarm ?? false`), Video loss (`video.loss.alarm`),
Camera covered (`video.blind.alarm`), Low voltage (`low.voltage.alarm`) and Emergency
(`emergency.alarm`), the card fault Storage (`storage.media.malfunction`, Fault/OK) and the free
space of cards 1 and 2 (`storage.media.free.size.N / storage.media.total.size.N * 100`, %); its
decoder sends no mileage, so its template has no Mileage entry. A unit put on it keeps a Storage
sensor of its own, as if it had detached the template's: not every recorder sends the card fault.
One that has the name of another entry of the template is replaced.

## What the server does with them

- Every unit gets its protocol's default sensors, keeping the ids `ignition`, `odometer` and
  `signal`:

  | Protocol  | Ignition                 | Odometer, km                     | Signal                              |
  | --------- | ------------------------ | -------------------------------- | ----------------------------------- |
  | Teltonika | `teltonika.239 != 0`     | `teltonika.16 * 0.001`           | `teltonika.21`                      |
  | JT/T 808  | `bit(jt808.status, 1)`   | `jt808.0x01 / 10`                | `jt808.0xe8_0x2003_4 ?? jt808.0x30` |
  | Howen     | `howen.basic.acc`        | `howen.statistics.total * 0.001` | `howen.network.signal`              |
  | N9M       | `engine.ignition.status` | —                                | `gsm.signal.level`                  |

  N9M units also get the alarm and card sensors listed under the N9M template. Power off (`shutdown.alarm ?? false`)
  reads Off from the first regular message after a shutdown, even when the recorder never sent the
  alarm's end. An alert on one of the other alarms, or on Storage, holds until the recorder reports the end. A unit whose protocol is not known yet gets the GPS-only system sensors, and its
  protocol's defaults when the server first learns it, as long as nobody changed them.
- Telemetry keeps `position.valid` as a column. Its `acc` and `odometer_km` columns hold what the
  unit's Ignition and Mileage sensors read, so trips and boards keep their queries.
- Every other parameter is stored when it changes (`sensor_change`), the mileage and signal
  included. Only the SIM's ICCID and the modem's IMEI are not.
- A message read back (`GET /v1/vehicles/{id}/messages`) carries its parameters under these names.
- Migration 0041 moved stored history to these names and rewrote formulas over the old ones. A unit
  whose protocol nobody knew then is moved when its protocol is first learned. Some old names were
  values intake rebuilt, which no formula rebuilds from what the device sends now. A sensor over one
  of them reads the old history and nothing new, and its owner rebuilds it from the raw key:

  | Old name                                    | Now                                                    |
  | ------------------------------------------- | ------------------------------------------------------ |
  | `adas.*`, `dms.*`, `bsd.*`, `harsh.alarm.*` | the T/JSATL12 additions as hex, `jt808.0x64` to `0x67` |
  | `gnss.constellation.enum` (`GPS+BeiDou`)    | `jt808.status`, bits 19 to 22                          |
  | `ibutton.code` (byte-reversed, 0 left out)  | `teltonika.78`, 16 hex digits as sent                  |
  | `gsm.sim.iccid` (decimal)                   | `teltonika.11`, hex, not stored                        |
- The alarms column is shown only for protocols with an alarm word (JT/T 808 and its profiles).

## Camera health

The SD card state, the lens covered state and the lost channels arrive as fields of the gateway's
health notice (`ingestHealth.sd`, `ingestHealth.obstructed`, `ingestHealth.lostChannels`), not as
parameters. The server stores them on the unit (`cameraSd`, `cameraObstructed`,
`cameraLostChannels`, with the onset times `cameraSdSince`, `cameraObstructedSince` and
`cameraLostSince`) and every reader derives the one status through `cameraHealthOf` in
`packages/contract/src/plain/camera.ts`. A unit with a Storage or Lens covered sensor reads that
sensor instead, through `sensedCamera`; a unit without one keeps what its camera's last notice said.
A card that never reported is `unknown`, not a fault.

## Adding a device

1. **Capture.** Put what the device sends in `gateway/testdata/<device>/` as hex, one message per
   file (`0200.hex` is a JT/T 808 location report body). The folder's name is the profile the
   device runs, when it runs one.
2. **Map.** The adapter produces the standard fix and `position.valid`, and sends every other
   value under `<protocol>.<native id>` as the device sent it. Add the rows to this page.
3. **Expect.** Beside the capture, write the position the gateway must send for it
   (`0200.json`). `internal/decode/capture_test.go` fails when a standard parameter is missing or
   the position differs, and the protocol is supported when its captures pass.
4. **Template.** A device model's template says which sensors (ignition, mileage, storage) its
   units get from these parameters, with any scaling as a formula. A model's template lives in a
   migration like `0034_teltonika_templates.sql`; a new device needs no change above the gateway.

`gateway/testdata/jt808` is built to the letter of the standards rather than captured;
`gateway/testdata/streamax-bus` is a report a terminal sent.
