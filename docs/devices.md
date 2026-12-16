# Devices

What a camera sends reaches the platform as a message of two parts: the **standard** GNSS fix, the
same for every device, and the device's own **parameters**. This page lists what each protocol
adapter in `gateway/` maps, and how a device is added.

## Names

One grammar for every name: lowercase, dotted, general to specific, no unit in the name. The last
segment says the kind of value where there is one: `.status` (a lasting boolean), `.event`, `.alarm`,
`.enum`, `.count`, `.level`, `.voltage`, `.duration`, `.bitmask`. A thing a device has several of
takes a number segment (`ain.1`). Values carry no unit either: the adapter converts what the
protocol sends to km/h, km, m, degrees, volts, litres and seconds.

A mapped parameter has no protocol in its name, so two devices that report the same fact under
different ids end up under one name. What is not mapped keeps its protocol id under the protocol's
prefix (`jt808.0xe1`) with the bytes as hex, and is renamed once when somebody maps it. Nothing a
device sent is dropped.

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

`position.valid` is a parameter every adapter sets. The gateway sends an invalid fix as it came; the
server decides what it means: the unit does not move, no distance is added, the point is not drawn.
A message without `position.valid` counts as no fix. The server also refuses a fix at 0,0, outside
the globe or from the future, whatever the device said.

## JT/T 808, JT/T 1078, T/JSATL12

`gateway/internal/decode/params.go` and `params_alarm.go`. A known id with the wrong length is kept
as `jt808.0xNN`.

| Source                    | Name                                                          | Kind         | Note                                                                          |
| ------------------------- | ------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------- |
| alarm word                | `alarm.bitmask`                                               | 32 bits      | the bits that are set also travel by name in `alarms`                         |
| status word               | `status.bitmask`                                              | 32 bits      |                                                                               |
| status bit 0 (ACC)        | `engine.ignition.status`                                      | boolean      |                                                                               |
| status bit 1 (positioned) | `position.valid`                                              | boolean      |                                                                               |
| status bit 12             | `door.lock.status`                                            | boolean      | true when locked                                                              |
| status bits 18 to 21      | `gnss.constellation.enum`                                     | text         | `BeiDou`, `GLONASS`, `GPS`, `Galileo`, joined by `+`; absent when none is set |
| 0x01                      | `vehicle.mileage`                                             | km           |                                                                               |
| 0x02                      | `fuel.volume`                                                 | l            |                                                                               |
| 0x03                      | `tachograph.speed`                                            | km/h         | the tachograph's speed, beside the GNSS one                                   |
| 0x04                      | `alarm.event.id`                                              | number       | the alarm a person has to confirm                                             |
| 0x14 (1078)               | `video.alarm.bitmask`                                         | 32 bits      |                                                                               |
| 0x15 (1078)               | `video.signal.lost.bitmask`                                   | 32 bits      | one bit per channel                                                           |
| 0x16 (1078)               | `video.obstructed.bitmask`                                    | 32 bits      | one bit per channel                                                           |
| 0x17 (1078)               | `storage.fault.bitmask`                                       | 16 bits      | one bit per storage unit                                                      |
| 0x25                      | `vehicle.signal.bitmask`                                      | 32 bits      | the extended vehicle signal word: lights, indicators, brake                   |
| 0x2a                      | `io.bitmask`                                                  | 16 bits      |                                                                               |
| 0x2b                      | `ain.0`, `ain.1`                                              | raw AD value | AD0 and AD1, numbered as the standard numbers them                            |
| 0x30                      | `gsm.signal.level`                                            | number       | as the modem grades it                                                        |
| 0x31                      | `position.satellites`                                         | count        | the standard field                                                            |
| 0x64, 0x65, 0x66, 0x67    | `adas.alarm.*`, `dms.alarm.*`, `bsd.alarm.*`, `harsh.alarm.*` |              | the parts below                                                               |
| 0xEB                      | `jt808.0xeb_0xNNNN`                                           | hex          | one per vendor item, by the item's id                                         |
| any other id              | `jt808.0xNN`                                                  | hex          |                                                                               |

The parts of an alarm addition, under its prefix:

| Name                      | Kind   | Note                                             |
| ------------------------- | ------ | ------------------------------------------------ |
| `.alarm.type`             | text   | the standard's name for the code, or `code 0xNN` |
| `.alarm.id`               | number |                                                  |
| `.alarm.state`            | text   | `none`, `start`, `end`                           |
| `.alarm.level`            | text   | `minor`, `severe`; absent when not sent          |
| `.alarm.fatigue.level`    | number | DMS, when not zero                               |
| `.alarm.front_speed`      | km/h   | ADAS, when not zero                              |
| `.alarm.headway.duration` | s      | ADAS, when not zero                              |
| `.alarm.duration`         | s      | harsh driving only                               |
| `.alarm.threshold`        | number | harsh driving only                               |
| `.alarm.speed`            | km/h   |                                                  |
| `.alarm.altitude`         | m      |                                                  |
| `.alarm.number`           | text   | the alarm number its files are filed under       |
| `.alarm.file.count`       | count  |                                                  |

### Profile `jimi`

Addition 0xE8, read by sub-type; the addition itself also travels as `jt808.0xe8`.

| Source                             | Name                           | Kind   |
| ---------------------------------- | ------------------------------ | ------ |
| 0x2003 and 0x2005, battery         | `battery.voltage`              | V      |
| 0x2003 and 0x2005, external supply | `external.powersource.voltage` | V      |
| 0x2003, signal                     | `gsm.signal.level`             | number |

### Profile `streamax-bus`

The profile reuses 0x14 to 0x17 for other things than JT/T 1078 does, so on a device it names
those ids never take the names above. None of them is mapped yet:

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

| Source                          | Name                                                | Kind    |
| ------------------------------- | --------------------------------------------------- | ------- |
| location, fix                   | `position.valid`                                    | bool    |
| location, accuracy              | `howen.position.accuracy`                           | number  |
| basic, ACC                      | `engine.ignition.status`                            | bool    |
| basic, brake                    | `howen.brake.status`                                | bool    |
| basic, left and right indicator | `howen.turn.left.status`, `howen.turn.right.status` | bool    |
| basic, reverse                  | `howen.reverse.status`                              | bool    |
| basic, doors                    | `howen.doors.bitmask`                               | number  |
| statistics, total mileage       | `vehicle.mileage`                                   | km      |
| statistics, mileage today       | `howen.mileage.today`                               | km      |
| network, signal                 | `howen.gsm.signal.level`                            | 1 to 10 |

A disk the recorder calls abnormal sets the SD card to failing; a full disk is not a fault,
because a recorder overwrites its oldest footage by design.

Alarms become events by their event code, and for codes 4 (inputs) and 30 (driver and road
assistance) by the sub-code as well:

| Code            | Event                         | Code                | Event                |
| --------------- | ----------------------------- | ------------------- | -------------------- |
| 3               | `camera_obstructed`           | 20                  | `device_fault` (GPS) |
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

## Teltonika (Codec 8, 8E, 12)

`gateway/internal/teltonika/` and `gateway/internal/teltonika/mapping/`, over the wire library at
`github.com/assettrackhq/teltonika`. Trackers connect by TCP to `FS_TELTONIKA_ADDR`, default
`0.0.0.0:5027`. A tracker opens the connection with its IMEI: an allowed IMEI is answered with
`0x01` and AVL packets follow; any other IMEI is answered with `0x00`, the connection closes and the
IMEI goes on the knocking list. The allowlist, pre-auth gate, connection meter and raw log are the
ones JT/T 808 uses.

Codec 8 and 8E carry the AVL records. A packet with one record is `live`; one with several is
`batch`. The gateway acknowledges the record count, in four bytes, once every record has reached the
sink, so a record stays on the device's flash until then. A bad CRC or a mismatched record count gets
no acknowledgement and the device resends. Record time is UTC milliseconds, so `FS_DEVICE_TZ` does
not apply.

`position.valid` is true when the fix has satellites, the latitude is not `0x7FFFFFFF` and IO 69 is
not `2` (no fix). Every other value takes the name below, converted to the unit shown; an unmapped
IO id is kept as `teltonika.<id>`, decimal, and a variable-length value from Codec 8E is hex (IO 385
goes out as `ble.beacons`).

| IO id         | Parameter                                         | Value                                        |
| ------------- | ------------------------------------------------- | -------------------------------------------- |
| 1 to 4        | `din.1` … `din.4`                                 | boolean                                      |
| 9, 10         | `ain.1`, `ain.2`                                  | V, ×0.001                                    |
| 11            | `gsm.sim.iccid`                                   | text                                         |
| 16            | `vehicle.mileage`                                 | km, from m                                   |
| 21            | `gsm.signal.level`                                | as sent, 0 to 5                              |
| 25 to 28      | `ble.sensor.temperature.1` … `.4`                 | °C, ×0.01 signed                             |
| 66            | `external.powersource.voltage`                    | V, ×0.001                                    |
| 67            | `battery.voltage`                                 | V, ×0.001                                    |
| 68            | `battery.current`                                 | A, ×0.001                                    |
| 69            | `gnss.state.enum`                                 | as sent                                      |
| 72 to 75      | `sensor.temperature.1` … `.4`                     | °C, ×0.1 signed                              |
| 78            | `ibutton.code`                                    | 16 hex digits, absent when zero              |
| 83            | `can.fuel.consumed`                               | l, ×0.1                                      |
| 84            | `can.fuel.volume`                                 | l, ×0.1                                      |
| 85            | `can.engine.rpm`                                  | as sent                                      |
| 87            | `can.vehicle.mileage`                             | km, from m                                   |
| 89            | `can.fuel.level`                                  | %, as sent                                   |
| 113           | `battery.level`                                   | %, as sent                                   |
| 179, 180      | `dout.1`, `dout.2`                                | boolean                                      |
| 181, 182      | `position.pdop`, `position.hdop`                  | ×0.1                                         |
| 199           | `segment.vehicle.mileage`                         | km, from m                                   |
| 200           | `sleep.mode.enum`                                 | as sent                                      |
| 205, 206      | `gsm.cellid`, `gsm.lac`                           | as sent                                      |
| 239           | `engine.ignition.status`                          | boolean                                      |
| 240           | `movement.status`                                 | boolean                                      |
| 241           | `gsm.operator.code`                               | as sent, MCC and MNC together                |
| 250           | `trip.status`                                     | boolean                                      |
| 251           | `idle.status`                                     | boolean                                      |
| 254           | `absolute.acceleration`                           | as sent; `harsh.cornering.angle` when 253 = 3 |
| 255           | `overspeeding.speed`                              | km/h, as sent                                |

A record with priority 2 raises `sos`. When the record's event IO is set, it raises an event from
these ids:

| Event IO | Event                                                        |
| -------- | ------------------------------------------------------------ |
| 239      | `ignition_on` when 1, `ignition_off` otherwise               |
| 246      | `tow` when 1                                                  |
| 247      | `collision`, any non-zero value in `detail`                   |
| 249      | `device_fault`, with `detail.reason = jamming` when 1         |
| 252      | `power_cut` when 1                                            |
| 253      | `harsh_accel`, `harsh_brake` or `harsh_corner` for 1, 2 or 3 |
| 255      | `overspeed`, the speed in `detail`                            |

Commands are queued by the server and sent over Codec 12 when the unit is connected. A queued
command can be withdrawn (`cancelled`), and API keys cannot send commands.

| Command                             | What it does                                   | Who may send                          |
| ----------------------------------- | ---------------------------------------------- | ------------------------------------- |
| `output.set {index, on}`            | sets digital output 1 to 4 (`setdigout`)       | owner                                 |
| `config.get {keys}`                 | reads decimal parameter keys (`getparam`)      | owner and operator                    |
| `config.set {values}`               | writes decimal parameter keys (`setparam`)     | owner                                 |
| `reboot`                            | restarts the tracker (`cpureset`)              | owner and operator                    |
| `position.request`                  | asks for an immediate fix (`getgps`)          | owner and operator                    |
| `custom {text}`                     | sends raw command text                         | owner                                 |

The server seeds three Teltonika templates with every organisation. FMB920 gives Ignition, Mileage,
Power (`external.powersource.voltage`), Battery (`battery.voltage`) and Signal (`gsm.signal.level`);
FMB130 and FMC130 give the same sensors and add Input 1 (`din.1`) and Temperature
(`sensor.temperature.1`).

## What the server does with them

- Telemetry keeps columns for four of them until sensors read parameters: `position.valid`,
  `engine.ignition.status`, `vehicle.mileage` and `gsm.signal.level`. A device that sends no
  mileage or ignition leaves the unit's last value as it was.
- Every other parameter is stored when it changes (`sensor_change`). The mileage, the signal and
  the validity are not, since their columns hold them for every message; nor are
  `jt808.0xeb_0x00b2` and `jt808.0xeb_0x00d5`, the SIM's ICCID and the modem's IMEI.
- A message read back (`GET /v1/vehicles/{id}/messages`) carries its parameters under these names.

## Adding a device

1. **Capture.** Put what the device sends in `gateway/testdata/<device>/` as hex, one message per
   file (`0200.hex` is a JT/T 808 location report body). The folder's name is the profile the
   device runs, when it runs one.
2. **Map.** The adapter produces the standard fix and `position.valid`, gives each value it
   understands a name in the grammar above (an existing name when the fact is the same) and
   converts it to the standard unit. The rest goes out under the protocol's prefix. Add the rows to
   this page.
3. **Expect.** Beside the capture, write the position the gateway must send for it
   (`0200.json`). `internal/decode/capture_test.go` fails when a standard parameter is missing or
   the position differs, and the protocol is supported when its captures pass.
4. **Template.** A device model's template says which sensors (ignition, mileage, storage) its
   units get from these parameters. A model's template lives in a migration like
   `0034_teltonika_templates.sql`; the four columns above are all the server reads, and a new device
   needs no change above the gateway.

`gateway/testdata/jt808` is built to the letter of the standards rather than captured;
`gateway/testdata/streamax-bus` is a report a terminal sent.
