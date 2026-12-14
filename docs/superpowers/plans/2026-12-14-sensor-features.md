# Sensors delivery 4: trip detection and features follow the types — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trip detection settings live on each unit; trips, parkings, idling and engine hours follow the unit's Ignition sensor (or movement when it has none); trip distance and the odometer follow the Mileage sensor (or GPS); Storage and Lens covered sensors give camera status its reasons; changing a trip setting or the Ignition sensor recalculates the unit from every stored message.

**Architecture:** The engine keeps its typed `ignition` and `mileage` message fields; the adapter fills them from the unit's sensors instead of the fixed `acc`/`odometer_km` columns. Live batches evaluate the unit's sensor set over the batch (`evaluateSpan`, which seeds `prev()`); recalculation rebuilds each stored message's parameters (`paramsAlongMany` + column params + key sets) and evaluates the same set chunk by chunk. Calculator settings become per device: `profiles()` answers a layer per unit built from its trip settings. The engine's own `sensorDefinitions()` port stays empty: the app's formula sensors are evaluated by the app, so no engine release is needed.

**Tech Stack:** Hono + drizzle + Postgres (server), fleet-telematics-engine 0.8.0, zod contract, React console, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-12-sensors-design.md` — Delivery item 4 and "Trip detection".

## Global Constraints

- AGENTS.md binds every task (contract first, openapi, domain via index.ts, 350 lines, messages, audit, RLS, limits with `FS_*` and a reason, commit rules).
- Today's install limits become the defaults a unit starts with: `FS_MOVING_KMH` 3, `FS_TRIP_STILL_SECONDS` 120, `FS_TRIP_MIN_MOVING_SECONDS` 60, `FS_TRIP_SHORTEST_SECONDS` 120, `FS_TRIP_LEAST_KM` 0.3, `FS_SILENCE_ENDS_TRIP_MINUTES` 15, and new `FS_IDLE_SHORTEST_SECONDS` 300 (the engine's shipped idle minimum). `FS_IDLE_BLIP_SECONDS` stays install-wide.
- A recalculation covers every message the install keeps (its retention); it runs as the existing chunked background replay, never the whole history in memory. Trip notes and purposes survive it (they already do).
- Counters are not recalculated: a Mileage or Engine hours sensor change applies from now on; stored odometer values stay.
- The `acc`, `odometer_km` and `rssi` columns stay as stored history and keep backing `telemetry_driving`.
- No hint sentences, no " · ", house rows only.

## Rulings (spec leaves these open)

1. **Storage of settings:** `vehicle.trip jsonb not null default '{}'`; a missing key means the install default, so a later default change reaches units that never set it. The answer gives the effective values and which are the unit's own.
2. **Movement detection** `ignition` (default) or `speed`. A unit with no Ignition sensor detects by speed whatever the setting says, and the answer says so (`detection: 'speed'`, `ignitionSensor: false`).
3. **Ignition value:** the Ignition sensor's value at the message (1/0); `null` (not available) reads as off for detection, as `acc` absent does today.
4. **Mileage:** the engine message's `mileage` is the Mileage sensor's value; trip distance uses the counter difference over the trip when the unit has a Mileage sensor and both ends have a value, else GPS distance as today. The unit odometer shown is the Mileage sensor's latest reading, else `vehicle.odometer_km`.
5. **Camera status:** a unit with a Storage sensor takes its SD state from it (digital: on → `failing`, off → `ok`; otherwise the state word matched to `ok`/`missing`/`failing` case-insensitively, any other word with tone red → `failing`, else `ok`; not available → `unknown`). Lens covered sensors on → reason `lens_covered` naming their channels. A unit without those sensors keeps today's health-notice columns. `cameraSd`/`cameraObstructed` stay on the wire as the effective values; they go when no unit relies on the fallback (a later step, noted in the PR).
6. **Recalculate triggers:** a PATCH that changes any trip setting; an own or template change to an Ignition sensor (create, delete, type to/from ignition, formula, calibration, bounds, validator, unavailable); apply/leave/detach when the unit's Ignition sensor differs before and after. Each calls `requestReplay(unit, new Date(0))`; one audit row per change already exists for the write itself.
7. **Board status** (`statusOf`, moving/idle/stopped) uses the unit's moving speed and still time; it keeps reading `acc` for ignition (the index), which a later step may move to the sensor.
8. **Silence (gap) per unit:** the sweeper and the feed's plausibility checks read each unit's gap.
9. **Replay floor:** the existing retention floor stands ("every message the install keeps"); the spec's `FS_REPLAY_MOST_DAYS` is already gone.

## Review Focus

1. A unit whose Ignition sensor reads a custom parameter (not `engine.ignition.status`): live trips and a full recalculation both open trips on that parameter.
2. A recalculation after changing the moving speed gives the same trips as live ingestion would have with that setting (the replay and live paths agree).
3. A unit with no Ignition sensor, setting `ignition`: trips by speed, and the console says speed.
4. Changing a trip setting twice quickly: one recompute ends with the last setting (requestReplay is idempotent from 0).
5. A Storage sensor not available: camera status `unknown`, not `ok` and not a fault.

---

### Task 1: Per-unit trip settings and per-device calculators

**Files:** `apps/server/drizzle/0020_unit_trip.sql`, `db/schema/fleet.ts`, `config/limits.ts`, `packages/contract/src/fleet.ts` (unit answer `trip`, `unitPatch.trip`), `domain/fleet/{unitInput.ts,vehicles.ts,units.ts}`, `routes/vehicles.ts`, `mcp/writes/units.ts`, `adapters/engine/{calculators.ts,context.ts,feed.ts}`, `jobs/intervals.ts`, tests.

**Interfaces (produces):** `TripSettings {detection:'ignition'|'speed', movingKmh, stillSeconds, minMovingSeconds, shortestSeconds, leastKm, idleShortestSeconds, gapMinutes}`; `tripSettingsOf(vehicleRow): TripSettings` (effective, defaults from limits); `calculatorsFor(settings, hasIgnition): layer`; unit answer `trip: {settings: TripSettings, own: (keyof TripSettings)[], ignitionSensor: boolean}`.

- [ ] Failing tests: calculators per unit (selector `$speed > N` for speed, `$ignition && $speed > N` otherwise; idle min from idleShortestSeconds); PATCH trip validates ranges and recomputes (requestReplay spy) and audits; per-unit gap in feed plausibility and the sweeper; statusOf per-unit speed/still; Review Focus 4.
- [ ] Implement; openapi, golden, mobile types; commit.

### Task 2: Ignition and mileage come from the unit's sensors

**Files:** `adapters/engine/{message.ts,feed.ts,replay.ts,jobContext.ts}`, `domain/ingest/{paramsRead.ts,along.ts}` (reuse), `domain/sensors/*` (trigger hook), `domain/fleet/units.ts` (odometer), `domain/ingest/trips.ts` (distance), tests.

**Interfaces:** `engineInputs(unit, rows): Message[]` for both paths: ignition and mileage from the evaluated Ignition and Mileage sensors (Rulings 3, 4); a `sensorsChanged(unit, before, after)` predicate for Ruling 6 used by config, follow and template writes.

- [ ] Failing tests: Review Focus 1, 2, 3; trip distance from the counter when present, GPS otherwise; odometer from the Mileage sensor; an Ignition sensor edit requests a replay, a Signal edit does not; a template edit reaches every unit on it.
- [ ] Implement; commit.

### Task 3: Camera status from Storage and Lens covered sensors

**Files:** `packages/contract/src/plain/camera.ts` (unchanged shape), `domain/fleet/units.ts`, `domain/events/attention.ts`, `reports/fleet/sql.ts` (if the effective value must reach reports), tests.

- [ ] Failing tests: Ruling 5 cases, Review Focus 5, fallback for a unit without sensors; implement; commit.

### Task 4: Trip detection in the unit's settings

**Files:** `apps/web/src/components/domain/UnitRows.tsx` (+ a `TripRows.tsx` if over 350), messages, mock, stories if a new element.

- [ ] A "Trip detection" RowGroup: Movement detection (PickRow: Ignition and speed / Speed only; shows Speed only, disabled, with no Ignition sensor), then number rows with units (TextRow inputMode decimal, as delivery 2's bounds) for every setting in the spec's table. A value equal to the default shows as the default; clearing a row returns it to the default. Auto-apply. Visual check; commit.

### Task 5: End to end and PR

- [ ] e2e: change a unit's minimum moving speed and see the setting stick; a Speed only switch. Full checks; PR per AGENTS.md; merge when green.
