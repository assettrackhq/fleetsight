# Sensors: configurable per unit, then templates

Design for issue #33 (part of #30, builds on #32). Approved approach: sensors per unit, templates after.

## Why

Every sensor the console shows today is one of seven fixed readings over telemetry columns
(`apps/server/src/domain/ingest/sensors.ts`). A fleet manager cannot turn a device parameter into a
fuel level, a door, a temperature or a driver card, cannot calibrate a tank, and cannot reuse a setup
across vehicles with the same camera. Other platforms hard-code their sensor kinds; this one should
not: a sensor is whatever the user defines over the parameters #32 delivers.

Ignition, mileage, storage and lens covered are not universal device facts, so features must read
"the unit's ignition sensor", never a parameter. A sensor type is that universal layer.

## Goals

- A user defines sensors on a unit: name, type, formula over parameters, unit, calibration table,
  bounds, validator, an icon, and how its value reads: on/off words and colours for a digital sensor,
  a table of value ranges with a word and a colour for a number (temperature: below -18 Frozen blue,
  -18 to 5 Cold green, above 5 Too warm red).
- Signed integers work: the gateway passes raw integers unsigned; `signed(x, bits)` reads them as
  two's complement.
- Editing a sensor changes what history reads as, not only new messages.
- Templates: a named set of sensors that many units follow live.
- Features read sensor types: trips from the ignition sensor, mileage from the mileage counter, with
  fallbacks for units that lack them; camera status reasons from storage and lens covered sensors.

## Non-goals

- **A state does nothing beyond its colour and words where the sensor is shown.** No events, no
  notifications, no status change. Alerts are a separate feature (in progress elsewhere) and may
  read sensor states later.
- Fuel fillings and drains, fuel estimates from speed: a later issue.
- MCP writes for sensors: reads only here.

## Anti-goals

- A hard-coded list of sensor kinds with their own code paths: types are roles a feature reads, and
  everything a user sees about a sensor comes from its definition.
- A sensor value of 0 when its parameter is missing: missing is empty.
- Anything on screen changing for existing units when this ships: they get sensors that reproduce
  today's readings.

## Approaches considered

- **A. Sensors per unit in their own table, templates after (chosen).** Each sensor is a row on its
  unit; a template is a named set units follow live, with Detach. Most work; fits fleets of identical
  cameras, and a new device model is a template, not code.
- B. Templates only: every sensor lives in a template, a unit picks one. Less to build; one odd
  vehicle needs its own template.
- C. Sensors as a jsonb list on the vehicle, like `channels`. Fastest; no reuse, no per-sensor
  audit, editing 50 units is 50 edits.

## The model

A **sensor** belongs to one unit, ordered within it:

| Field              | Notes                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------- |
| name               | unique on the unit; formulas call it `$[Fuel level]`                                      |
| type               | see Types; fixed after creation is not required, changing it is allowed                   |
| formula            | over parameter names and other sensors (see Formula)                                      |
| unit               | free text (`l`, `°C`, `V`); empty for digital and text                                    |
| calibration        | optional x→y points, piecewise linear between points, CSV paste in the editor             |
| bounds             | optional min/max; outside is empty                                                        |
| validator          | optional other sensor and a mode (the list in #33)                                        |
| icon               | a name from a curated set; each type has a default                                        |
| digital            | for digital types: `on` and `off`, each a word and a tone                                 |
| intervals          | for number types: ordered ranges `from`..`to` (open ends allowed), each a word and a tone |
| shown              | false makes it a building block only (used by other sensors, not listed)                  |
| when not available | Skip (default) or Use value with a number; see Availability                               |
| template link      | set when it comes from a template (third PR)                                              |

**Evaluation order is fixed:** formula → calibration → bounds → validation → state (digital words or
the interval the value falls in). A value no interval covers reads plain, with no tone.

**Tones** are a small named palette in the contract (`plain/`): neutral, blue, green, yellow, orange,
red, purple. The console maps each to a theme colour for light and dark. A tone is stored by name,
never as a hex value, so a theme change restyles every sensor.

**Icons** are a curated list of names in the contract (`plain/`), each drawn by the console from its
icons module: thermometer, fuel, gauge, key, door, battery, plug, signal, weight, user/card, droplet,
snowflake, lock, power, hard drive, camera-off, timer, milestone, and a generic dot. Each type has a
default icon; a user may pick any.

### Types

Roles a feature reads, plus free ones:

- **Ignition** (digital): trips, parkings, idling, engine hours. One per unit.
- **Mileage counter** (km): absolute odometer. One per unit.
- **Engine hours counter** (h). One per unit.
- **Fuel level** (l): several sum to the unit's level.
- **Fuel consumption rate** (l/h), **Fuel volume consumed** (l).
- **Driver identification** (text).
- **Private use** (digital).
- **Storage** (digital): the card or disk works. One per unit.
- **Lens covered** (digital): per channel, the channel chosen on the sensor.
- **Counter** (number), **Custom** (number or text), **Custom digital** (on/off).

Presets in the add menu fill a name, unit and icon over Custom or Custom digital: Temperature, Door,
Voltage, Load weight, RPM, Seatbelt. A preset is not a type.

Speed, course, altitude and satellites come from the standard fix and are **system sensors**: always
present, not editable, listed with the unit's sensors.

### Formula

The engine's expression language, extended:

- parameter names as #32 names them (`engine.ignition.status`, `vehicle.mileage`, `ain.0`,
  `jt808.0xe1`), other sensors by `$[Name]`;
- `bit(x, n)` (counted from 1), `bits(x, from, count)`, `x & mask`, `x >> n`;
- `signed(x, bits)`: two's complement of the lowest `bits` bits;
- `hex(s)` (exists), `prev(x)` for the previous message's value, `a ?? b` for the first available;
- text functions for driver ids: `substr`, `len`, `lower`, `upper`, `ltrim`, `rtrim`, `lfill`, `dec`;
- numbers as constants, `+ - * /`, comparisons, `if(c, a, b)`.

A formula is parsed on save; the error goes back to the
field with the parser's message. A sensor must not depend on itself through formulas or validators;
checked on save.

### Availability

Devices do not send every parameter in every message. What they send is kept; nothing is dropped
and nothing is invented.

- **A parameter is available at a message only if that message carried it.** Parameters are stored
  as changes, which cannot tell "sent again with the same value" from "not sent", so each telemetry
  row records the set of keys its message carried: the distinct key sets go in a small table, and a
  row holds a 4-byte reference to its set. A value at a message is the last change at or before it,
  and it counts only if its key is in that message's set.
- A sensor is **not available** at a message when a parameter its formula needs is not available,
  when the value falls outside its bounds, or when its validator fails.
- **On screen** a sensor shows its last valid value, or N/A when it never had one. How long ago that
  value came is in the hover (Monitoring panel, chips, Info pane), never glued to the value with a
  separator.
- **In logic** (trips, validators, other sensors' formulas) each sensor has a "When not available"
  setting: **Skip** (default; the message does not count for decisions on this sensor, so a trip
  state holds) or **Use value** with a number, such as 0.
- `prev(x)` is the value at the unit's previous message where `x` was available.

### Ownership of the model

The contract owns the model: `SensorType`, presets, tones, icons, states. The engine parses and
evaluates formulas, calibrates and validates; its own `SENSOR_TYPES` catalogue is not used by this
install, so no type list exists twice. The engine release adds `$[Name]` (names with spaces), `??`,
`bit`, `bits`, `signed`, the text functions, and piecewise-linear calibration that extends the end
segments (its current `calibrate` clamps), behind an option so its other users keep clamping.

### Where values are computed

**At read time, from the parameter history** (`sensor_change` plus the fix in `telemetry`), never
stored. That is what makes an edit recalculate history and keeps one source of truth. The reads that
show sensors (latest readings, the series, the message table, MCP `read_sensors`) evaluate the unit's
compiled sensors over the messages they already load; windows are already limited by
`FS_SENSOR_*` limits. A series evaluates every message in the window first and thins after, so
`prev()` and validators see the real previous message. Fleet readings load the last two messages per
unit for the same reason. The engine evaluates the same definitions per message for trips, so the
console and the trips agree.

### Templates (third PR)

An install-wide (per organisation) named set of sensors for a device model. Live: a unit on a
template shows its sensors read-only; editing the template changes every unit on it. Detach copies
a sensor into the unit's own. No per-unit overrides. One template entry may carry several formulas
under one type (a seatbelt per seat), giving one sensor each. The install ships a JT/T 808 EH26
template, seeded into every organisation, including ones created later. Existing units are not
moved onto it: their first-PR sensors already read the same, and Apply is the user's choice.

## Delivery

Four pull requests, in order. The engine change is released first as a new
`fleet-telematics-engine` version (its own public repository, release tarball the server pins).

1. **Engine, storage, evaluation.** Engine: `bit`, `bits`, `signed`, `prev`, `??`, text functions,
   with tests, released. Contract `packages/contract/src/sensors.ts`: `SensorDef`, `SensorType`,
   tones and icons in `plain/`, the routes; the reading (`sensor` in `telemetry.ts`) grows `type`,
   `unit`, `icon`, `tone`, `state` (the word) and a raw number. Table `sensor` with RLS and
   migration; the key-set table and the telemetry reference (see Availability), filled from intake on; every existing unit gets Ignition (`engine.ignition.status`), Mileage counter
   (`vehicle.mileage`) and Signal (Custom, `gsm.signal.level`) so screens stay the same. Routes
   `/v1/vehicles/{id}/sensors/config` (list, create, change, delete, reorder, preview over the last N
   messages); action `sensors.write`; audit rows; limits `FS_SENSORS_PER_UNIT`,
   `FS_SENSOR_TABLE_POINTS`, `FS_SENSOR_INTERVALS`. `domain/ingest/sensors.ts` reads the unit's
   sensors instead of the fixed list. MCP `read_sensors` returns the new shape, `list_sensor_config`
   is a new read tool.
2. **Editor and display.** A Sensors section in the unit's settings (list, reorder, add by type or
   preset) and a side-panel editor: formula with the unit's parameters as suggestions and a live
   preview, calibration grid with CSV paste, bounds, validator, icon picker, on/off words and tones,
   interval table. Chips, the Info pane, Monitoring and charts take icon, unit and tone from the
   definition; digital sensors draw as steps by type, not by the key `ignition`. Mobile shows the
   reading's icon, word and tone where it lists sensors.
3. **Templates.** Settings › Sensor templates: create from a unit's sensors, edit, apply; a templated
   sensor shows its template and Detach; the EH26 template ships.
4. **Trip detection and features follow the types.** See Trip detection. The engine port answers the unit's sensors and passes parameters
   in `rawData`: trips, parkings, idling and engine hours follow the ignition sensor, or movement
   when a unit has none; mileage follows the counter, or GPS distance. Storage and lens covered give
   camera status its reasons; Storage may be digital or a state sensor (value → word and tone), so
   `ok`, `missing` and `failing` survive. `cameraSd` and `cameraObstructed` go once their sensors
   replace them. The internal `acc`, `odometer_km` and `rssi` columns **stay** as the stored history
   of those parameters (they are left out of `sensor_change` for size) and keep backing the
   `telemetry_driving` index; sensors read them under their parameter names.

## Trip detection

Trip detection settings move from install-wide limits to **each unit's settings, General section**,
with today's limits as the defaults a new unit starts with:

| Setting                                                       | Unit                              | Today's install limit             |
| ------------------------------------------------------------- | --------------------------------- | --------------------------------- |
| Movement detection                                            | Ignition and speed, or Speed only | ignition and speed                |
| Minimum moving speed                                          | km/h                              | `FS_MOVING_KMH` 3                 |
| Minimum parking time (still and still on the trip until then) | s                                 | `FS_TRIP_STILL_SECONDS` 120       |
| Minimum moving time before a trip opens                       | s                                 | `FS_TRIP_MIN_MOVING_SECONDS` 60   |
| Minimum trip time                                             | s                                 | `FS_TRIP_SHORTEST_SECONDS` 120    |
| Minimum trip distance                                         | km                                | `FS_TRIP_LEAST_KM` 0.3            |
| Minimum idling time                                           | s                                 | new, `FS_IDLE_SHORTEST_SECONDS`   |
| Longest gap between messages inside a trip                    | min                               | `FS_SILENCE_ENDS_TRIP_MINUTES` 15 |

- **Movement detection** reads the unit's Ignition sensor; a unit without one detects by speed only.
- **The gap rule** is about message timestamps, not the connection: two consecutive messages further
  apart than the setting end the trip between them, and a jump in position across such a gap is not
  treated as a bad fix.
- **Late messages recalculate.** A camera that re-sends what it could not deliver (blind-area
  messages, older than what is already stored) makes the server recompute that unit from the
  earliest late message on; the filled gap no longer splits the trip. This exists today behind a
  7-day cap (`FS_REPLAY_MOST_DAYS`); the cap and its variable go. A recompute covers every message
  stored for the device.
- **Changing a trip setting or the Ignition sensor recalculates the unit from every message stored
  for its device: trips, parkings, idling and engine hours, as a background job. Trip notes and purposes
  survive it, as they already survive a recalculation. An audit row records who changed the setting.
  The recompute reads the unit's messages in chunks, never the whole history in memory at once.
- **Counters are not recalculated:** a change to the Mileage counter or Engine hours counter applies
  from now on; stored odometer values stay as they were.

## Left to the builder

- Table shape beyond the fields above (one `sensor` table with jsonb for calibration, digital and
  intervals is the expected shape).
- The exact icon list and default icon per type, within the set named above.
- Preview window size (`FS_SENSOR_PREVIEW_MESSAGES`).
- How the editor lays out, within the house rows and side panel; no hint sentences in the UI.
