# Sensors delivery 2: editor and display — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A unit's owner can list, add, reorder, edit and delete its sensors in the console, and every place a reading shows takes its icon, unit, word and tone from the sensor's definition.

**Architecture:** The server side of sensors (table, evaluation, config routes, preview) shipped in delivery 1. This plan adds what the console needs from the wire (series sensors carry type, icon and digital; series points for messages without a fix; the unit's parameter names; presets and default words in the contract), then the display layer (one icon map and one tone map in the console, gaps drawn as gaps, steps by type), then the editor: a Sensors section in the unit's Settings tab and a side panel per sensor.

**Tech Stack:** Hono + drizzle (server), zod contract, React + Vite + Tailwind console, Paraglide messages, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-12-sensors-design.md` (Delivery 2, Goals, The model, Availability). Recon of the code it touches: `/private/tmp/claude-501/s/817918915718/scratchpad/recon-editor.md`.

## Global Constraints

- AGENTS.md binds every task: contract first, then `pnpm --filter @fleetsight-core/contract openapi` and `pnpm biome format --write packages/contract/openapi.json`; domain imported through `index.ts`; 350-line limit per source file; every console string in `apps/web/messages/<module>/en.json` as `<module>_<element>_<what>`; `common_*` first.
- No helper or hint sentences in the UI. No " · " joining texts; details go in a hover.
- Reuse the house elements (`components/ui/setting-rows`, `components/ui/field`, `Panel`, `PaneSection`, `TitleInput`, `MoreMenu`, `Segmented`, `DataTable`, `Badge`/`Dot`). A new element only where none exists (named per task below), built from the kit's parts and added to Storybook.
- Settings auto-apply: an edit to an existing sensor is sent when it changes (debounced for text), as the unit rows do; a new sensor is kept only on Add.
- `sensors.write` is owner only. A non-owner sees the list and the panel read-only (rows `disabled`), and no preview (the route needs the action).
- No number without a reason: a value an install might change goes in `apps/server/src/config/sensorLimits.ts` with an `FS_*` variable; the console reads limits it needs from the contract or the answer, never hard-codes the server's.
- Missing is empty: a sensor with no value shows `—` or `N/A` as today, never 0; a gap in a chart is a gap.
- Tones are names (`SENSOR_TONES`); the console maps each to theme colours for light and dark; `neutral` is no colour.
- Commits follow AGENTS.md "Commits" (present-tense subject ≤72, prose body, `Checked:` trailer, no tool markers, no Co-authored-by).
- Visual tasks use the frontend-design discipline and are checked in a browser with playwriter in a new tab of the agent's own; never navigate the user's tabs. Stop every server you start.

## Review Focus

1. A sensor edited from the panel while the preview is in flight: the preview answers for the formula on screen, not an older one (latest request wins).
2. A non-owner opening the panel: every control disabled, no preview request sent, no delete.
3. A digital sensor added with no words: it reads On/Off, not the raw 1/0, everywhere it shows.
4. A chart over a window where the sensor has gaps or the unit had no fix: the line breaks, the readout says `—`, nothing reads 0.
5. Reordering by drag then editing quickly: the order and the edit both stick (no stale list overwrites a newer one).

---

### Task 1: The wire carries what the console draws

**Files:**

- Modify: `packages/contract/src/plain/sensors.ts`, `packages/contract/src/sensors.ts`, `packages/contract/src/telemetry.ts`
- Modify: `apps/server/src/domain/sensors/defaults.ts`, `apps/server/src/domain/sensors/config.ts`, `apps/server/src/domain/ingest/series.ts`, `apps/server/src/domain/media/share/clip.ts` (and the seed path it reaches), `apps/server/src/routes/sensors.ts`
- Test: `apps/server/src/routes/sensorConfig.test.ts`, `apps/server/src/routes/sensors.test.ts`, `apps/server/src/domain/sensors/*.test.ts`, golden `routes/__golden__/reads.json`

**Interfaces:**

- Produces (contract, plain/sensors.ts): `SENSOR_PRESETS: readonly { key: 'temperature'|'door'|'voltage'|'loadWeight'|'rpm'|'seatbelt'; type: 'custom'|'customDigital'; unit: string; icon: SensorIcon }[]` — temperature custom °C thermometer; door customDigital '' door; voltage custom V battery; loadWeight custom kg weight; rpm custom rpm gauge; seatbelt customDigital '' lock. The preset's name is a console message, not contract text.
- Produces: `sensorDefs` grows `parameters: string[]` — every parameter name the unit's camera has sent (the union of its `param_keys` sets, sorted), for the formula suggestions.
- Produces: `sensorSeries.sensors[]` grows `type: SensorKind`, `icon: SensorIcon`, `digital: boolean` (true for `DIGITAL_TYPES` and the ignition system row).
- Produces: `sensorSeries.points[].position` becomes nullable; a message without a valid fix is a point with `position: null` and its sensor values.
- Produces: a digital type created or retyped with no `digital` gets `{ on: { word: 'On', tone: 'neutral' }, off: { word: 'Off', tone: 'neutral' } }` from `withDefaults`/`retyped`.

- [ ] **Step 1: Failing tests.** In `sensorConfig.test.ts`: creating `{name:'Door', type:'customDigital', formula:'din.1'}` answers `digital.on.word === 'On'` and `digital.off.word === 'Off'`; GET config answers `parameters` containing every key of a seeded key set, sorted, no duplicates. In `sensors.test.ts`: the series of a unit whose window holds a message with `valid=false` has a point with `position: null` carrying that message's values; `sensors[]` entries carry `type`, `icon`, `digital` (ignition `digital: true`, speed `false`).
- [ ] **Step 2: Run them, see them fail.** `cd apps/server && npx vitest run src/routes/sensorConfig.test.ts src/routes/sensors.test.ts`
- [ ] **Step 3: Contract** fields above, then the server: defaults for digital words; `parameters` read from `paramKeys` for the unit's ident; series keeps invalid-fix messages as points with `position: null` on both the thinned and the every-message path (thinning must not drop a whole no-fix window); series sensor entries carry type, icon, digital.
- [ ] **Step 4: Public clip links stop replaying from the first message.** `sharedSeries` passes an option down to the seed so that a `prev()` accumulator whose seed walk (`seedBefore`) does not resolve reads as missing on a shared link instead of falling back to `replayTo`. Test: a shared series over a unit with a `prev()` accumulator whose resolution needs the replay returns the point with that sensor absent, and `replayTo` is not called (spy). Ruling recorded in the PR: a public link may not start an unbounded walk; a signed-in reader still gets the exact value.
- [ ] **Step 5:** `pnpm --filter @fleetsight-core/contract openapi`, format it, update the golden with `-u` and read the diff (only the new fields), mock types: `pnpm mobile-types`.
- [ ] **Step 6:** server tests, `pnpm check`, `pnpm -r type-check`; commit.

### Task 2: One icon map and one tone map in the console

**Files:**

- Modify: `apps/web/src/components/icons.tsx` (the eleven missing lucide glyphs: thermometer, fuel, door, battery, signal, weight, card, droplet, snowflake, power, cameraOff)
- Create: `apps/web/src/components/domain/sensors/look.ts` (or `.tsx`): `SENSOR_GLYPH: Record<SensorIcon, Icon>`, `sensorGlyph(icon)`, `TONE_TEXT/TONE_DOT: Record<SensorTone, string>` class maps for light and dark (neutral = muted/no colour), and `SensorValue({ reading })` rendering icon + value + unit + tone with the time in the hover.
- Modify: `apps/web/src/styles/theme.css` only if a tone has no theme colour (yellow, red, purple): reuse `--warning`, `--danger`, `--accent-swatch-violet` before adding a variable.
- Test: `look.test.ts` — every `SENSOR_ICONS` name has a glyph and every `SENSOR_TONES` name a class (exhaustive record), `renderToStaticMarkup(<SensorValue …/>)` shows the word for a state and `N/A` for none.
- Story: add the tones and glyphs to the existing Inventory/Icons (it reads the source) and one `SensorValue` story.

- [ ] Steps: failing test → maps → story → `pnpm --filter @fleetsight-core/web test && type-check` → commit.

### Task 3: Every reading takes its look from the definition

**Files (from the recon):** `screens/monitoring/chips.ts` + `CardChips.tsx` (chip shows the glyph instead of the label, tone on the value), `screens/monitoring/modules/sensors.tsx` (`SensorsModule`, `SensorFacts`), `screens/unit/general/data/sensors.tsx` (`Items` list), `screens/unit/general/data/info.tsx` (ignition from the unit's ignition-type sensor reading when there is one, else `unit.acc` as today), `components/domain/timeline/sensors.tsx`, `screens/monitoring/SensorPane.tsx`, `screens/monitoring/moment.ts`, `screens/unit/params.ts`, `screens/unit/fields.ts`, `charts/trend.tsx`, the demo mock (`apps/web/src/mock`).

**Interfaces:** consumes Task 1's series `type/icon/digital` and Task 2's `SensorValue`, `sensorGlyph`.

- [ ] **Step 1: Failing tests** beside the code (`*.test.ts`): the step-line set comes from `series.sensors.filter(s => s.digital)` (a custom digital sensor with a random id draws as steps, the key `ignition` is no longer special); a series value missing at a point yields a gap (`null`), and the readout `—`, in the three places that used `?? 0` (`timeline/sensors.tsx:108`, `SensorPane.tsx:105`, `charts/trend.tsx:120`); a point with `position: null` is drawn on the chart and skipped on the map.
- [ ] **Step 2:** implement; keep chart colours by slot (`charts/tones.ts`), the tone colours the value text and the step fill only where the house chart already supports a colour per lane — do not invent a new chart.
- [ ] **Step 3:** demo mock answers series with the new fields and a `/sensors/config` GET (the seeded seven plus `parameters`).
- [ ] **Step 4:** visual check in the demo (monitoring card chips, module, unit Data → Sensors, telemetry chart with a gap); screenshots in the scratchpad.
- [ ] **Step 5:** web tests, type-check, build, `pnpm check`; commit.

### Task 4: The Sensors section: list, add, reorder, delete

**Files:**

- Create: `apps/web/src/screens/unit/sensors/` — `list.tsx` (the section), `add.ts` (what the add menu offers: every type except `system`, a type in `SINGLE_TYPES` the unit already has is disabled, then the presets), `api.ts` (load/create/patch/delete/order against the config routes, one queue so writes never cross).
- Modify: `apps/web/src/screens/unit/UnitSettings.tsx` (a second Card "Sensors" beside or under the unit rows; same `can(me,'sensors.write')` gate), messages `apps/web/messages/unit/en.json`.
- Test: `add.test.ts` (menu contents and the single-type rule), `api.test.ts` (writes serialised; a reorder after an edit sends the newest order).

**Interfaces:** the list rows show glyph, name, type word, formula in mono (truncated, full in hover), hidden ones marked by the existing muted style; drag reorder reuses `useDrag` (`screens/events/drag.ts`) or the HTML5 pattern of `screens/unit/general/fields.tsx`, whichever the section's layout fits; system sensors listed last, not draggable, not editable. Row click opens the panel (Task 5). Add opens the panel prefilled (preset: name from its message, unit, icon; type default icon from `TYPE_ICON`). Delete from the panel's `MoreMenu` with `deleteItem`, a sensor another sensor reads is refused by the server: show its `error` via the house receipt.

- [ ] Steps: failing tests → implement → visual check → commit.

### Task 5: The sensor panel: fields, formula with suggestions, live preview

**Files:** `apps/web/src/screens/unit/sensors/panel.tsx`, `formula.tsx`, `preview.tsx` (each under 350 lines), messages, tests `formula.test.ts`, `preview.test.ts`.

**Interfaces:**

- `Panel` with `TitleInput` (name), `MoreMenu` (delete), `PaneSection`s: Value (type `PickRow`, formula, unit `TextRow`, icon), Reads as (digital words and tones for digital types; intervals for number types — Task 6), Limits (bounds, calibration — Task 6), Logic (validator `PickRow` of the unit's other sensors + mode from `SENSOR_VALIDATIONS`; when not available: `SegmentRow` Skip / Use value + number; shown `SwitchRow`; channel for lensCovered).
- Icon and tone pickers: new small elements built on `MenuRow`/`Options` (icon: a grid of glyphs from `SENSOR_GLYPH`; tone: swatch dots like `screens/settings/look.tsx`). Story for each.
- Formula: a mono `Input` (or `Textarea` for long ones) with a suggestion popover reusing the Popover + `SearchField` + list pattern of `timeline/sensors.tsx:205-283`: typing a word suggests matching `parameters` (Task 1) and `$[Name]` of the unit's other sensors; choosing inserts at the caret. The server's error for a bad formula shows under the field (from the PATCH or preview 400 `error`).
- Preview: `POST …/sensors/config/preview` with the draft, debounced; the latest request wins (an older answer arriving later is dropped); shows the last points as time + text + state tone; hidden for non-owners.
- Edits to an existing sensor PATCH on change (debounced for text inputs) through Task 4's queue; a new sensor is created on Add.

- [ ] Steps: failing tests (suggestion matching and insertion at caret; preview latest-wins) → implement → visual check (owner and viewer) → commit.

### Task 6: Calibration grid with CSV paste, bounds, intervals

**Files:** `apps/web/src/screens/unit/sensors/table.tsx` (one small editable row-list element reused by both grids), `calibration.ts` (paste parsing via `cells()` from `screens/settings/Units/list.ts`), messages, tests `calibration.test.ts`.

**Interfaces:**

- The editable row-list: rows of `Input`s with an add row and a remove button per row, keyboard friendly; this is the one new element the spec needs and nothing in the kit covers; story added.
- Calibration: x→y points; pasting two columns (tab, comma or semicolon, a header row skipped when not numeric) replaces the points; at most the server's point limit (read the 400 when over; do not hard-code 128).
- Bounds: min/max number inputs; empty is none.
- Intervals (number types): from / to (empty = open end), word, tone; order as entered; the server checks from < to.
- Same auto-apply as Task 5.

- [ ] Steps: failing tests (paste parse: tab/comma/semicolon, header skipped, decimal comma rejected or handled as the server does, open ends) → implement → visual check → commit.

### Task 7: End to end, docs, PR

**Files:** `apps/web/e2e/sensors.e2e.ts`, `README.md`/`docs` only where they describe the unit settings.

- [ ] e2e on the stand: owner opens a unit's Settings, adds a Temperature preset sensor with formula `ain.0 / 10`, sees the preview, sets an interval below 0 "Frozen" blue, closes; the unit's Data → Sensors shows the sensor with its glyph; reorders it to the top; deletes it.
- [ ] Mobile: no sensor list exists in the mobile client, so nothing changes there; the PR says so.
- [ ] Full checks: `pnpm check`, `pnpm -r type-check`, `pnpm max-lines`, `pnpm mobile-types`, `pnpm -r test`, web build, e2e.
- [ ] PR per AGENTS.md, then merge once CI is green.
