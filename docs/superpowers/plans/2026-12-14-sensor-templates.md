# Sensors delivery 3: templates — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An organisation keeps named sensor sets (templates) that units follow live; Settings › Sensor templates creates one from a unit's sensors, edits and applies it; a templated sensor shows its template and can be detached; a JT/T 808 EH26 template is seeded into every organisation.

**Architecture:** Two new org tables, `sensor_template` and `sensor_template_entry`, and a nullable `vehicle.sensor_template_id`. `sensorsOf(vehicleIds)` (the one loader every reader uses) merges a unit's template sensors with its own, so evaluation, series, preview and MCP reads follow the template with no other change. Writes to a template check every unit on it with `compileSet` before they land. The console reuses the delivery 2 editor (list, panel, sections, ranges) against a second target: a template instead of a unit.

**Tech Stack:** Hono + drizzle + Postgres RLS (server), zod contract, React + Vite console, Paraglide, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-12-sensors-design.md` — "Templates (third PR)" and Delivery item 3.

## Global Constraints

- AGENTS.md binds every task: contract first, then `pnpm --filter @fleetsight-core/contract openapi` and `pnpm exec biome format --write packages/contract/openapi.json`; domain modules imported through `index.ts`; 350-line limit; messages in `apps/web/messages/<module>/en.json`; every write audited; limits in `config/limits.ts` (or `config/sensorLimits.ts`) with `FS_*` and a reason.
- Every new table with `org_id`: ENABLE + FORCE RLS, policy `org` (USING and WITH CHECK `org_id = ANY (ARRAY(SELECT app.org_ids()))`), policy `system` for `fs_system`, `byOrg` in its schema; `db/rls.test.ts` must pass. Data migrations that touch org rows start with `SET LOCAL ROLE fs_system`. `org_id` filled from `currentOrg()`.
- No default config beyond what the spec names: the EH26 template is the one seeded template (spec says it ships); no unit is moved onto it.
- No hint sentences, no " · ", reuse the house elements and the delivery 2 editor; new elements only where none exists, with a story.
- `sensors.write` (owner only) guards every template and apply write; reads are open to every role.
- Commits follow AGENTS.md (no tool markers, no Co-authored-by, `Checked:` trailer).

## Rulings (spec leaves these open)

1. **Entries and formulas.** An entry holds the sensor fields of `sensorBody` with `formulas: string[]` (1..`FS_TEMPLATE_FORMULAS`, default 16) in place of `formula`. One formula gives one sensor named as the entry; n formulas give n sensors named `<name> 1..n`. For `lensCovered`, the sensor from formula i gets channel i+1.
2. **Ids.** A template sensor's id on a unit is `t.<entryId>.<i>` (i from 1), stable across edits, so chips and charts keep pointing at it. Own sensor ids never start with `t.`.
3. **Order.** A unit lists its template's sensors first, in template order, then its own sensors, then system sensors.
4. **Apply.** Applying a template to a unit removes the unit's own non-system sensors that clash with the template's by name or by a single-type rule (`SINGLE_TYPES`), after a confirm in the console; other own sensors stay. One template per unit.
5. **Leave.** Taking a unit off its template detaches every template sensor first (copies them into the unit's own), so a reading never vanishes.
6. **Detach.** Detach copies one template sensor into the unit's own with a new id and the same name, and stops it following the template; the template still lists it for other units, and the unit hides that entry (a per-unit `detached` list of entry ids on the vehicle row, cleared on Leave/Apply).
7. **Template writes refuse** when any unit on the template would fail `compileSet` (name clash with an own sensor, a loop, a second single type); the 400 names the first unit.
8. **No recompute.** Sensors are read at query time (delivery 1); a template edit needs no recalculation. Trip and counter recalculation is delivery 4.
9. **EH26 template**, seeded into every organisation by a migration function plus an AFTER INSERT trigger on `organization` (the 0014 pattern): Ignition `engine.ignition.status` (ignition); Mileage `vehicle.mileage` (mileage, km); Storage `storage.fault.bitmask != 0` (storage, Fault red / OK neutral words); Lens covered with formulas `bit(video.obstructed.bitmask, 0)` and `bit(video.obstructed.bitmask, 1)` (lensCovered, channels 1 and 2); Signal `gsm.signal.level` (custom, icon signal). The task verifies each formula compiles against the engine before it is seeded.
10. **MCP** reads already go through `sensorsOf` and so show template sensors; no new MCP writes in this delivery.

## Review Focus

1. Two orgs: org A's template is invisible to org B, including through apply by id and through the seed.
2. A template edit that would break one of 50 units on it is refused, and nothing is written for any unit.
3. A unit leaves its template: every reading it showed before still shows after, same names.
4. A detached sensor keeps reading the same values and does not change when the template changes.
5. A unit whose own sensor reads `$[Mileage]` and the template renames Mileage: refused (rule 7), not a silently broken formula.

---

### Task 1: Storage, contract and the read seam

**Files:** `apps/server/src/db/schema/sensors.ts` (+ template tables), `apps/server/drizzle/0019_sensor_templates.sql` (generated + hand-written RLS, seed function, trigger, backfill), `packages/contract/src/sensors.ts` (template shapes and routes), `apps/server/src/domain/sensors/{config.ts,templates.ts,index.ts}`, `apps/server/src/config/sensorLimits.ts`.

**Interfaces (produces):**

- Contract: `sensorTemplate {id, name, entries: templateEntry[], units: number}`, `templateEntry = sensor fields with formulas: string[] and id`, `sensorTemplates {templates}`; `sensorDef` grows `template: {id, name} | null` (null for own and system sensors); `sensorDefs` grows `template: {id, name} | null` (the unit's).
- Server: `sensorsOf(vehicleIds)` returns own + template sensors per Rulings 1–3, 6; `templateSensors(template, vehicle)` pure, tested.

- [ ] Failing tests: rls.test passes for both tables; a unit on a template lists the template's sensors first with ids `t.<entry>.<i>` and `template` set; an entry with two formulas gives "Seat 1", "Seat 2"; a detached entry is not listed; org B cannot see org A's template; a new organisation gets the EH26 template and an existing one gets it from the backfill; each EH26 formula compiles.
- [ ] Implement, generate the migration (`pnpm --filter @fleetsight-core/server db:generate`), add RLS/seed by hand, openapi, golden, mobile-types; commit.

### Task 2: Template writes, apply, leave, detach

**Files:** `apps/server/src/domain/sensors/templates.ts` (+ `templateWrites.ts` if over 350), `apps/server/src/routes/sensorTemplates.ts`, contract routes, tests.

**Interfaces (produces):** routes under `/v1/sensor-templates`: GET list, POST create (`{name}` or `{name, fromUnit}` copying a unit's own non-system sensors), PATCH `/{id}` (name), DELETE `/{id}` (refused while units follow it), POST/PATCH/DELETE `/{id}/entries[/{entryId}]`, PUT `/{id}/entries/order`, POST `/{id}/preview` is not needed (preview runs against a unit). Unit routes: PUT `/v1/vehicles/{id}/sensors/template` `{templateId|null}` (apply or leave, Rulings 4–5), POST `/v1/vehicles/{id}/sensors/config/{sensorId}/detach`. All `sensors.write`, audited.

- [ ] Failing tests: Review Focus 2, 3, 4, 5; apply removes only clashing own sensors; delete refused while followed; fromUnit copies own sensors; audit rows written.
- [ ] Implement; openapi, golden; commit.

### Task 3: Settings › Sensor templates

**Files:** `apps/web/src/screens/settings/SensorTemplates/` (index, panel), `apps/web/src/app/nav.ts`, `screens/settings/index.tsx`, `screens/unit/sensors/api.ts` and `store.ts` generalised to a target (`{kind:'unit', id} | {kind:'template', id}`), messages, demo mock.

- [ ] A list of templates (name, number of units) with the house SplitView; a template opens a panel listing its entries with the delivery 2 list rows, add by type/preset, reorder, delete, rename; an entry opens the delivery 2 sensor panel bound to the template target, with a formulas list (one row per formula, add/remove) in place of the single formula, and no preview (no unit). Create offers "From a unit…" (unit picker) or empty. Visual check, story for the formulas list; commit.

### Task 4: The unit follows a template

**Files:** `apps/web/src/screens/unit/sensors/{list.tsx,panel.tsx}`, messages, mock.

- [ ] The unit's Sensors card shows a Template row (PickRow: None or a template) at its top; choosing applies after a Confirm naming the sensors it removes; None leaves (Confirm). Template rows show the template name as their type badge and open read-only; their panel's menu has Detach (and a link to the template). Visual check owner and viewer; commit.

### Task 5: End to end and PR

- [ ] e2e: create a template from a unit, apply it to a second unit, see its sensors there read-only, detach one, leave the template, delete the template. Full checks; PR per AGENTS.md; merge when green.
