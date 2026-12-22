# Device protocols beyond JT/T 808, starting with Teltonika

The gateway speaks one family today: JT/T 808, 1078 and T/JSATL12, with vendor differences held in
profiles and dialects. This spec sets the shape every further protocol takes, and Teltonika
(FMB/FMC/FMM, Codec 8 and 8E) is the first one built to it.

## What stays as it is

The boundary already holds, and nothing above the gateway learns which protocol a device speaks.

- **Names.** `docs/devices.md` keeps the one grammar: dotted, lowercase, no unit, no protocol
  in a mapped name. The protocol prefix appears only on a value nobody has mapped yet. The grammar
  follows the standard parameter names, which serve as a reference for what a Teltonika IO is called.
- **Contract.** `contract.Batch` (positions, events, media, health, log) is protocol-neutral. A
  Teltonika record becomes a `Position` with `Params`, and an event IO becomes an `Event`, as an
  808 report does.
- **Server.** Intake, `sensor_change`, the four named columns (`namedOf`), the sensors and the
  engine read names, never ids. A Teltonika unit gets ignition, mileage and signal without a server
  change once the gateway sends `engine.ignition.status`, `vehicle.mileage` and `gsm.signal.level`.
- **Unknown devices.** The allowlist refuses an unknown ident and records the attempt, and the
  console offers it under "knocking". Traccar drops it with a log line, and other platforms buffer their
  data. We keep the knocking list: nothing is stored for a device nobody has claimed, and nobody
  has to read a log to find it.
- **Late data.** The server already places a message at its own time (`paramWriter`, replay in
  `feed.ts` and `positions.ts`), so Traccar's reorder buffer is not needed. A Teltonika packet
  carries the backlog oldest first, and the server takes it as it takes a 0x0704 catch-up.

## Gateway layout

The wire is a library of its own, `github.com/assettrackhq/teltonika`, made the way
`github.com/assettrackhq/jt808` is: Apache-2.0, no dependencies, no allocation per packet,
its own design document (`docs/design.md` in that repository). It holds the framing, the
handshake, the codecs, the acknowledgement, the commands on the wire, the AVL ID list as
Teltonika publishes it, a server and a fake tracker. The test for what goes there: would
Traccar take it unchanged? What a Routly unit, sensor or event is stays in the gateway.

```
gateway/internal/
  device/          protocol-neutral: the session registry, Session, Command, Capabilities
  ingest/          the JT/T 808 listener, as today
  decode/          the JT/T 808 mapping, as today
  teltonika/       the listener on the library's server: allowlist, raw log, meter, sink,
                   the ACK once the sink holds the records, the command mapping
  teltonika/mapping/  the mapping: the IO table below, the event IOs, model profiles
  sink, media, live, api, meter, rawlog, ...   unchanged
```

The development workspace (`go.work` beside the repositories) lists `./teltonika`, so the
gateway builds against the checkout before a tag is pushed, as it does for jt808.

The JT/T 808 packages do not move. Moving them buys nothing until a third protocol shows what
the two have in common in practice, and the move would cost a diff over every handler.

`device` holds what the API needs to reach any connected device:

```go
type Session interface {
    Ident() string
    Protocol() string           // "jt808", "teltonika"
    Caps() Capabilities         // what the API may ask of it
    Do(ctx context.Context, c Command) (Answer, error)
}

type Capabilities struct {
    Video    bool // live, playback, card: the JT/T 1078 endpoints
    Outputs  int  // digital outputs a command may switch
    Text     bool // a free-text or hex command
}

type Registry struct{ /* ident → Session, the newest session wins */ }
```

Each listener registers its sessions in one `Registry`. The API looks a session up by ident and
refuses with `409 unsupported` when its capabilities lack what the call needs. The video endpoints
stay JT/T 808 calls behind `Caps().Video`.

## The Teltonika listener

- **Port.** `FS_TELTONIKA_ADDR`, default `0.0.0.0:5027`, the port Traccar listens on. An installer
  who has configured devices for Traccar changes only the host.
- **Handshake.** The device sends its IMEI first. An allowed IMEI gets `0x01`, and the gateway reads AVL
  packets after it. Any other IMEI gets `0x00`, the connection closes and the IMEI goes on the knocking
  list. The allowlist, the pre-auth gate, the connection meter and the raw log are the ones the
  808 listener uses.
- **Packets.** Codec 8, 8E and 16 over TCP: preamble, length, codec, record count, records, count
  again and a CRC-16. A bad CRC or mismatched counts gets no ACK, and the device resends.
- **ACK.** The record count, as four bytes, once every record has been handed to the sink. The
  device keeps its records on flash until the ACK, so an early ACK is the one way a Teltonika
  record can be lost. See "Left out" below.
- **Kind.** A packet with one record is `live`. A packet with several is `batch`, as a 0x0704
  catch-up is.
- **Clock.** Record time is UTC milliseconds, so `FS_DEVICE_TZ` does not apply.
- **Session log.** `session.opened` and `session.closed` as today, with the protocol in a new
  `LogEntry.Protocol` field, so the server learns what a unit speaks from the first connection.

## Mapping

`teltonika/mapping` holds one table (not `io`, which would shadow the standard library's package). Each row is an IO id, a name in the grammar, a scale, signedness
and a kind. The library's `ids.Lookup(model, id)` gives Teltonika's name, width and multiplier for
the model; the table here says what Routly calls the value. The defaults cover the FMB, FMC,
FMM and FMU families, the ones Traccar matches with `FM[B-Z]...|MTB100|MSP500`.

The names follow the standard parameter names wherever a standard name exists, because `docs/devices.md` already takes
the standard grammar. They differ in three ways, each for our grammar's sake: a thing a device has
several of takes a number segment (`din.1`, where the standard sends one `din` bitmask), a value is
converted to the unit the grammar names, and an enum keeps the device's number with a `.enum`
name. Traccar's key is given so a capture tested against Traccar's decoder can be read here.

Scales are the wiki's (`teltonika-codec/src/avl-ids.json`) for FMB920, or for the FMB models
that have the IO where FMB920 has not (Dallas temperatures, CAN). Traccar keys were read at commit
`6b944efba86b`.

| IO       | Wiki: name, raw unit                         | Traccar                             | Standard name                                                    | Ours                              | Conversion                                                                                                                                          |
| -------- | -------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| fix      | satellites, latitude                         | `valid`                             | `position.valid`                                                 | `position.valid`                  | satellites > 0, latitude ≠ 0x7FFFFFFF, and IO 69 is not 2 (no fix), as Traccar reads it                                                             |
| 239      | Ignition                                     | `ignition`                          | `engine.ignition.status`                                         | `engine.ignition.status`          | boolean                                                                                                                                             |
| 240      | Movement                                     | `motion`                            | `movement.status`                                                | `movement.status`                 | boolean                                                                                                                                             |
| 66       | External Voltage, ×0.001 V                   | `power`                             | `external.powersource.voltage`                                   | `external.powersource.voltage`    | ×0.001 → V                                                                                                                                          |
| 67       | Battery Voltage, ×0.001 V                    | `battery`                           | `battery.voltage`                                                | `battery.voltage`                 | ×0.001 → V                                                                                                                                          |
| 68       | Battery Current, ×0.001 A                    | `batteryCurrent`                    | `battery.current`                                                | `battery.current`                 | ×0.001 → A                                                                                                                                          |
| 113      | Battery Level, %                             | `batteryLevel`                      | `battery.level`                                                  | `battery.level`                   | as sent                                                                                                                                             |
| 16       | Total Odometer, m                            | `odometer`                          | `vehicle.mileage`                                                | `vehicle.mileage`                 | m → km                                                                                                                                              |
| 199      | Trip Odometer, m                             | `tripOdometer`                      | `segment.vehicle.mileage`                                        | `segment.vehicle.mileage`         | m → km                                                                                                                                              |
| 21       | GSM Signal, 0–5                              | `rssi`                              | `gsm.signal.level`, %                                            | `gsm.signal.level`                | as sent, the way the 808 adapter sends the modem's grade                                                                                            |
| 205      | GSM Cell ID                                  | `cid2g`                             | `gsm.cellid`                                                     | `gsm.cellid`                      | as sent                                                                                                                                             |
| 206      | GSM Area Code                                | `lac`                               | `gsm.lac`                                                        | `gsm.lac`                         | as sent                                                                                                                                             |
| 241      | Active GSM Operator                          | `operator`                          | `gsm.operator.code`                                              | `gsm.operator.code`               | as sent (MCC and MNC run together)                                                                                                                  |
| 11       | ICCID1                                       | `iccid`                             | `gsm.sim.iccid`                                                  | `gsm.sim.iccid`                   | text                                                                                                                                                |
| 1–4      | Digital Input 1–4                            | `in1` … `in4`                       | `din` bitmask                                                    | `din.1` … `din.4`                 | boolean                                                                                                                                             |
| 179, 180 | Digital Output 1, 2                          | `out1`, `out2`                      | `dout` bitmask                                                   | `dout.1`, `dout.2`                | boolean                                                                                                                                             |
| 9, 10    | Analog Input 1, 2, ×0.001 V                  | `adc1`, `adc2`                      | `ain.1`, `ain.2`                                                 | `ain.1`, `ain.2`                  | ×0.001 → V                                                                                                                                          |
| 78       | iButton                                      | `driverUniqueId`                    | `ibutton.code`                                                   | `ibutton.code`                    | 16 hex digits, little-endian as on the fob, absent when zero                                                                                        |
| 69       | GNSS Status: 0 off, 1 fix, 2 no fix, 3 sleep | `io69`, and `valid` false on 2 or 4 | `gnss.state.enum`                                                | `gnss.state.enum`                 | as sent                                                                                                                                             |
| 181, 182 | GNSS PDOP, HDOP, ×0.1                        | `pdop`, `hdop`                      | `position.pdop`, `position.hdop`                                 | `position.pdop`, `position.hdop`  | ×0.1                                                                                                                                                |
| 200      | Sleep Mode: 0 none … 4 ultra                 | `sleepMode`                         | `sleep.mode.enum`                                                | `sleep.mode.enum`                 | as sent                                                                                                                                             |
| 72–75    | Dallas Temperature 1–4, ×0.1 °C              | `temp1` … `temp4`                   | `sensor.temperature`                                             | `sensor.temperature.1` … `.4`     | i32 ×0.1 → °C; the standard splits the sensor's error values off as `sensor.temperature.error.code`, and the codes come from a capture before we do |
| 25–28    | BLE Temperature #1–4, ×0.01 °C               | `bleTemp1` … `bleTemp4`             | `ble.sensor.temperature`                                         | `ble.sensor.temperature.1` … `.4` | ×0.01 → °C                                                                                                                                          |
| 250      | Trip: 0 stop, 1 start                        | not read                            | `trip.status`                                                    | `trip.status`                     | boolean                                                                                                                                             |
| 251      | Idling: 0 moving, 1 idling                   | alarm `idle`                        | `idle.status`                                                    | `idle.status`                     | boolean                                                                                                                                             |
| 89       | Fuel level (CAN), %                          | `fuelLevel`                         | `can.fuel.level`                                                 | `can.fuel.level`                  | as sent                                                                                                                                             |
| 84       | Fuel Level (CAN), ×0.1 l                     | `fuel`                              | `can.fuel.volume`                                                | `can.fuel.volume`                 | ×0.1 → l                                                                                                                                            |
| 83       | Fuel Consumed (CAN), ×0.1 l                  | `fuelUsed`                          | `can.fuel.consumed`                                              | `can.fuel.consumed`               | ×0.1 → l                                                                                                                                            |
| 85       | Engine RPM (CAN)                             | `rpm`                               | `can.engine.rpm`                                                 | `can.engine.rpm`                  | as sent                                                                                                                                             |
| 87       | Total Mileage (CAN), m                       | `obdOdometer`                       | `can.vehicle.mileage`                                            | `can.vehicle.mileage`             | m → km                                                                                                                                              |
| 255      | Over Speeding, km/h                          | not read                            | `overspeeding.speed`                                             | `overspeeding.speed`              | as sent                                                                                                                                             |
| 254      | Green Driving Value, g or rad                | not read                            | `absolute.acceleration`, or `harsh.cornering.angle` when 253 = 3 | the same, by 253                  | as sent                                                                                                                                             |
| 385      | Beacon (NX)                                  | `beacon*`                           | `ble.beacons`                                                    | `ble.beacons`                     | hex until a beacon profile reads it                                                                                                                 |

- **The CAN rows (81–89)** hold on FMB and FMC; on the FM6 family (FMB64x, FMC640, FMM640) the
  same ids mean other things, and Traccar maps them only when the model is not FM6. The default
  names them; the `fmc6xx` profile leaves them as `teltonika.<id>` for the IO file to name.
- **Unmapped IOs** go out as `teltonika.<id>`, decimal. The standard writes `custom.param.<id>` and
  Traccar `io<id>`; ours keeps the protocol in the prefix as `jt808.0x…` does. A fixed-size value
  is a number. A variable-length value, from the NX part of Codec 8E, is hex.
- **Profiles** work as the 808 ones do: per device through `FS_PROFILE_IDENTS` and
  `FS_PROFILE_FILE`, which the gateway splits before the 808 profiles are built. `fmb` is the
  default. `fmc6xx` is for FMC640 and FMC650, where the CAN ids differ and GNSS status is IO 71
  (0 off, 1 no antenna, 2 no fix, 3 fix, 4 sleep, 5 overcurrent) instead of 69; only 3 is a fix.
- **Model.** The model is not on the wire, so a profile is assigned by IMEI. Learning the model
  from `getver` is left out; see "Left out" below.
- **IO file.** `FS_TELTONIKA_IO_FILE` takes extra rows as JSON (`id`, `name`, `as`), as
  `LoadDialect` does for 808, so an installer can name an IO configured in the Teltonika
  Configurator without a release. A row overrides the profile's row for that id, and a bad file,
  an unknown key among them, stops the gateway at start.
- **Events.** A record whose event IO is set raises an event, with the type named from the existing
  catalog:

| Record                                                    | Traccar                                            | Standard name                                                              | Event type                                                                                |
| --------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| priority 2 (panic)                                        | no alarm                                           | —                                                                          | `sos`                                                                                     |
| 247 Crash detection ≠ 0 (1 real, 2 and 3 a limited trace) | `accident`, FMB only                               | `crash.event`                                                              | `collision`, the value in `detail`                                                        |
| 255 Over Speeding, event IO                               | no alarm                                           | `overspeeding.status`                                                      | `overspeed`, the speed in `detail`                                                        |
| 252 Unplug = 1                                            | `powerCut`                                         | `external.powersource.status`                                              | `power_cut`                                                                               |
| 246 Towing = 1                                            | `tow`                                              | `towing.alarm.status`                                                      | `tow`                                                                                     |
| 239 change                                                | —                                                  | —                                                                          | `ignition_on`, `ignition_off`                                                             |
| 253 Green driving type 1, 2, 3                            | `hardAcceleration`, `hardBraking`, `hardCornering` | `harsh.acceleration.event`, `harsh.braking.event`, `harsh.cornering.event` | `harsh_accel`, `harsh_brake`, `harsh_corner`, 254 in `detail`                             |
| 251 Idling = 1                                            | `idle`                                             | `idle.status`                                                              | none yet: `idle` is not in the event catalog, so the state goes out as `idle.status` only |
| 249 Jamming = 1                                           | `jamming`                                          | `gsm.jamming.alarm.status`                                                 | `device_fault`, with `detail.reason = jamming`                                            |

- **Tests.** Captures in the library's `testdata/<model>/` as hex, with the expected record beside
  each one, and the gateway tests what the table above makes of them. The first set is the packets
  from Traccar's `TeltonikaProtocolDecoderTest` (Apache-2.0, credited in the library's `NOTICE`).
  They test that the same bytes give the same facts Traccar reads, and that is the compatibility
  worth having. `docs/devices.md` gains a Teltonika section with the table above.

## Commands

The standard model, delivered through our own gateway. The gateway keeps no state about devices, so the
queue lives on the server.

- **One neutral call.** `POST /v1/devices/{ident}/command` with `{ name, properties }`. The names
  are `output.set {index, on}`, `config.get {keys}`, `config.set {values}`, `reboot`, `position.request`
  and `custom {text | hex}`.
  Teltonika sends them as Codec 12: `setdigout`, `getparam`, `setparam`, `cpureset`, `getgps`. JT/T
  808 sends the same names as 0x8105, 0x8106, 0x8103 and 0x8201. The JT/T 808 endpoints the console
  calls today stay where they are.
- **Server queue.** A command row has a TTL, attempts and a state (`queued`, `sent`, `answered`,
  `failed`, `expired`). It is delivered when the gateway reports `session.opened` for its ident, or
  at once if the ident is connected. Each command is an action in the contract, a `writeAudit` row
  and an MCP tool. The immobiliser (`output.set`) is its own action, held by a role.
- **Later.** The standard `condition`, such as "only when speed is 0", fits the row as an expression over
  the unit's last values. It waits for a customer who asks, since the console can already hold the
  button until the unit is stopped.

## Units without a camera

- The server keeps `protocol` on the unit, filled from `LogEntry.Protocol` at the first connection.
- `camera_channels` becomes nullable and stays null until a camera reports a channel count.
  A Teltonika unit therefore has no video tab, no camera fields in the form, and a commissioning
  readiness of `connected && fix` instead of the camera checks. The rule lives in
  `commissioning.tsx` and `Unit.tsx`.
- The sensor templates gain Teltonika FMB920, FMB130 and FMC130, using the names above.

## Video

- **KeepCam and ProCam** speak JT/T 808 and 1078. They
  connect to the 808 listener as they are. The first step is to connect one and see whether it
  needs a profile.
- **DualCam, ADAS and DSM on an FMx tracker** (not planned) speak Teltonika's camera protocol. The tracker is told
  through Codec 12 (`camreq`) and sends the file over a second TCP connection. The gateway stores it with
  `media.Store` and reports `contract.Media`. From there it is the clip pipeline that exists:
  MediaRef, alerts, webhooks and the console player.
  Neither live video nor card playback exists on these devices, and `Caps().Video` stays false.

## Long tail: a Traccar bridge, not planned

Traccar decodes over 200 protocols, and its `forward.type=json` posts each position with its
attributes. An optional `POST /v1/traccar` on the gateway takes those posts. It maps Traccar's
`KEY_*` attributes to our names and `ALARM_*` to event types, then sends them through the same sink. An install
that needs a device we have no adapter for puts a Traccar in front for that device alone. It gets the track, the
sensors and the events, without commands or video. The format of the forward body has to be checked
against Traccar's source before this is built.

Traccar Client (OsmAnd protocol, HTTP on 5055) is the cheapest second adapter after Teltonika.
It turns a driver's phone into a tracker, and the mobile client could reuse the same protocol.

## Order of work

Steps 1 to 4 are built. Step 4 shipped without UDP. Step 5 is not planned.

1. The library to its `v0.1.0` (its own order: framing, records, `ids/`, the server over TCP,
   Codec 12 and 14 commands), then the gateway's listener on it, the IO table, events, the
   Traccar captures and the `devices.md` section.
2. `protocol` on the unit, `camera_channels` nullable, the console without camera parts, and the
   templates.
3. The command call, the server queue and Codec 12, with the action, audit row and MCP tool.
4. Codec 16 from the library, the `fmc6xx` profile and the IO file.
5. DualCam files, the Traccar bridge and OsmAnd: not planned.

## Left out

Each of these waits for a fleet that needs it:

- **DualCam, the Traccar bridge and OsmAnd** (step 5).
- **UDP.** The library serves it (`server.ListenAndServeUDP`), but the gateway listens on TCP only.
  If it is ever built, it is off by default, as Howen and media UDP are.
- **`getver`.** A profile comes from the IMEI lists, not from the model the tracker reports.
- **A stricter ACK.** The ACK goes out once the sink has taken the records, which is also when the
  808 listener answers. The sink holds them in memory until the post or the spool, so a gateway
  that crashes in that window loses records the device has already let go. Teltonika's flash
  makes a stricter ACK possible: write the packet to the spool, synced, before the ACK. That costs
  one fsync per packet, about 30 per second at 1000 devices reporting every 30 seconds.
