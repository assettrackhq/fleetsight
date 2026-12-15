# Alerts phase 4: zones Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Alerts take a zone trigger (`{ kind: 'zone', zoneIds, groupIds, inside }`) and a zone filter of the same shape, fill `{zone}` from the name stored at fire time, and forget deleted zones and zone groups.

**Architecture:** The contract gains one zone shape used in both unions. The engine adapter expands zone groups to zone ids per batch, adds an alert's zones to the geofences of every unit it covers, and builds the trigger as a calculator: `inside: true` partitioned by geofence (one episode per zone; the zone comes from the partition in the transition id), `inside: false` one unpartitioned calculator over all the ids. A zone filter is one more geofence selector on a state trigger, and a point-in-zone test at the fix for an event or camera moment. Firings store `zone` (name) and, for `inside: true`, `zoneId` in their trigger.

**Tech Stack:** TypeScript, zod 4, Hono, drizzle/Postgres, fleet-telematics-engine 0.11, vitest, React + Vite, Paraglide messages.

**Spec:** `docs/superpowers/specs/2026-12-15-alerts-zones-design.md`

## Global Constraints

- Contract first; after any change under `packages/contract/src`: `pnpm --filter @fleetsight-core/contract openapi`, then `pnpm check --write` (biome format) and `pnpm mobile-types`. The generated `openapi.json` is committed.
- No `.ts`/`.tsx` source file over 350 lines (`pnpm max-lines`). Tight files: `packages/contract/src/alerts.ts` (329), `domain/alerts/fire.ts` (311), `domain/alerts/store.ts` (292), web `Alerts/panel.tsx` (344), `Alerts/parts.tsx` (325), `Alerts/condition.tsx` (323). Where a file would go over, the plan names the new file.
- `routes/*` and `mcp/*` import no `db/client.js` or `drizzle-orm`; domain modules are imported through their `index.ts`.
- A new limit lives in `config/shapeLimits.ts` with an `FS_*` variable and a comment saying why: `FS_ALERT_ZONES`, default 1000, "zone ids and zone group ids, each list on its own", same reason as `FS_ALERT_UNITS`.
- Every write by a person or key leaves an audit row: the alert changed by a zone or zone group delete is audited as `alerts.replace` with `{ zoneRemoved | zoneGroupRemoved, enabled }`.
- Console: every string in `apps/web/messages/settings/en.json` (keys `settings_<element>_<what>`), reuse `common_term_zones`, `settings_select_inside`, `settings_select_outside`; no helper text; no `" · "` separators; house rows only (`MenuRow`, `PickRow`, `SegmentRow`, `ManyRow`); settings auto-apply as the rest of the panel does.
- Install starts empty: no seeded zone alert.
- Commits: present-tense subject ≤ 72 chars, no prefix, blank line, prose body (why, what the diff does not show, what is left out), trailers last with `Checked:` listing commands and results. No `Co-authored-by`, no tool or model marker. Commit only when the task step says to.
- Server tests: `cd apps/server && npx vitest run <files> --no-file-parallelism`.

## Review Focus

1. **A unit inside a zone the alert does not name.** With `inside: true` partitioned by geofence, the engine opens a partition for every zone holding the fix, the alert's or not. Expected: no firing for an unrelated zone. Test: Task 2 "never fires for a zone the alert does not name, though the unit stands in it".
2. **`inside: false` whose zones expand to nothing** (its only group emptied). An empty geofence selector with `inside: false` holds everywhere. Expected: no calculator, no firing. Test: Task 2 `alertCalculator` "makes nothing for a zone trigger whose zones expand to none".
3. **A zone scoped on the map to another unit group.** Without the alert's zones in that unit's geofences, `inside: false` fires the moment it is saved. Expected: the zone is tested by geometry for every unit the alert covers. Test: Task 2 "watches a zone scoped to another unit group, so outside does not fire while inside it".
4. **Overlapping zones, entered A then B before leaving A.** The end of A must pair with A's start, not B's newer one (cap and the start's status follow the pair). Test: Task 2 "fires one episode per zone entered…" asserts each end's `zoneId` equals its start's, and Task 3 `judge` test does the same in memory.
5. **An event with no position under a zone filter.** Expected: the filter does not hold (as the engine's geofence selector answers false without a fix), for inside and outside alike. Test: Task 3 "checks a zone filter at the event's fix, and an event with no fix holds neither side".

---

## File Structure

| File                                                                                                         | Change                                                                             |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `packages/contract/src/alerts.ts`                                                                            | `zoneCondition` in both unions, `AlertZone` type, `{zone}` in the template comment |
| `apps/server/src/config/shapeLimits.ts`                                                                      | `alertParts.zones` (`FS_ALERT_ZONES`)                                              |
| `apps/server/src/domain/alerts/validate.ts`                                                                  | zone checks                                                                        |
| `apps/server/src/domain/alerts/store.ts`                                                                     | `forgetZone`                                                                       |
| `apps/server/src/routes/zones.ts`, `routes/zoneGroups.ts`, `mcp/writes/zones.ts`, `mcp/writes/zoneGroups.ts` | call `forgetZone` and audit                                                        |
| `apps/server/src/adapters/engine/zones.ts`                                                                   | `zoneMembers()`                                                                    |
| `apps/server/src/adapters/engine/alertZones.ts` (new)                                                        | `placeIds`, `hasPlace`, `partitionOf`, `withAlertZones`, `geofencesFor`            |
| `apps/server/src/adapters/engine/alerts.ts`                                                                  | zone trigger calculator, `zoneSelector`, `members` parameter                       |
| `apps/server/src/adapters/engine/context.ts`                                                                 | members into `alertsLayer`; `geofences` → `geofencesFor`                           |
| `apps/server/src/adapters/engine/memory.ts`                                                                  | draft members and extra geofences                                                  |
| `apps/server/src/domain/alerts/places.ts` (new)                                                              | `PlaceContext`, `placeContext`, `zoneAt`, `placeOf`, `placeFirings`                |
| `apps/server/src/domain/alerts/fire.ts`                                                                      | `Firing.place`, `triggerOf`, `startOf` pairing, `placeFirings` call                |
| `apps/server/src/domain/alerts/values.ts`                                                                    | `{zone}`                                                                           |
| `apps/server/src/domain/alerts/moments.ts`, `domain/ingest/momentState.ts`                                   | zone filter at the fix                                                             |
| `apps/server/src/domain/alerts/history.ts`, `judge.ts`                                                       | test over history with zones                                                       |
| `apps/web/src/screens/settings/Alerts/*`                                                                     | trigger and filter rows, texts, columns                                            |
| `plugin/skills/fleetsight/SKILL.md`, `apps/server/src/mcp/writes/alerts.ts`                                  | docs                                                                               |

---

### Task 1: The zone shape, its validation, its limit, and forgetting a deleted zone

**Files:**

- Modify: `packages/contract/src/alerts.ts:43-48` (beside `speedCondition`), `:79-97`, `:103-105`, `:154`
- Modify: `apps/server/src/config/shapeLimits.ts:12-19`
- Modify: `apps/server/src/domain/alerts/validate.ts:43-61` (`missingOf`), `:236-250`
- Modify: `apps/server/src/domain/alerts/store.ts` (after `forgetScope`, `:182-215`)
- Modify: `apps/server/src/routes/zones.ts:41-46`, `apps/server/src/routes/zoneGroups.ts:36-41`, `apps/server/src/mcp/writes/zones.ts:60-71`, `apps/server/src/mcp/writes/zoneGroups.ts:54-73`
- Test: `apps/server/src/routes/alerts.test.ts`, `apps/server/src/mcp/alerts.test.ts`

**Interfaces:**

- Produces (contract):

  ```ts
  const zoneCondition = answer({
    kind: z.literal('zone'),
    zoneIds: z.array(z.string()),
    groupIds: z.array(z.string()).describe('Zone groups, read as their zones at each batch.'),
    inside: z.boolean(),
  });
  export type AlertZone = Extract<AlertCondition, { kind: 'zone' }>;
  ```

  `zoneCondition` goes in `alertCondition` (with a `.describe`: inside, start is entering one of the zones and end leaving it, one episode per zone; outside, start is being outside all of them and end back inside one) and in `alertFilter`. Template comment gains `{zone}`. If `alerts.ts` passes 350 lines, move `ALERT_ROUTES` into `packages/contract/src/alertRoutes.ts` and export it from `index.ts`.
- Produces (server): `limits.alertParts.zones: number`; `forgetZone(gone: { zoneId: string } | { groupId: string }): Promise<{ id: string; enabled: boolean }[]>` exported from `domain/alerts/index.ts` (via `store.ts`).

- [ ] **Step 1: Write the failing route tests** in `routes/alerts.test.ts`, making zones through `POST /v1/zones` and `POST /v1/zone-groups` as `routes/zones.test.ts` does:

```ts
it('refuses a zone trigger or filter that names no zone, a zone not there, or two place conditions', async () => {
  const zone = (more) => ({ kind: 'zone', zoneIds: [], groupIds: [], inside: true, ...more });
  expect(await refusal({ trigger: zone({}) })).toBe(
    'trigger: a zone condition needs a zone or a zone group',
  );
  expect(await refusal({ trigger: zone({ zoneIds: ['nope'] }) })).toBe(
    'trigger.zoneIds: no zone with id nope',
  );
  expect(await refusal({ trigger: zone({ groupIds: ['nope'] }) })).toBe(
    'trigger.groupIds: no zone group with id nope',
  );
  expect(
    await refusal({ trigger: zone({ zoneIds: [depot] }), filters: [zone({ zoneIds: [depot] })] }),
  ).toBe('filters.0: a zone trigger takes no zone filter');
  expect(
    await refusal({
      trigger: zone({ zoneIds: [depot] }),
      filters: [{ kind: 'speed', test: 'above', above: 50 }],
    }),
  ).toBe('filters.0: a speed or sensor filter goes with an event or camera trigger only');
  expect(
    await refusal({ trigger: { kind: 'connection' }, filters: [zone({ zoneIds: [depot] })] }),
  ).toBe('filters: a connection takes no filters');
});

it('saves a zone trigger with a schedule, and a zone filter beside a speed trigger', async () => {
  // both answer 201 and read back with the same trigger and filters
});

it('takes a removed zone or zone group out of the alerts naming them, audited', async () => {
  // alert A: trigger zone { zoneIds: [depot] }            → DELETE zone depot → A enabled: false, trigger.zoneIds []
  // alert B: trigger zone { zoneIds: [depot, yard] }      → B enabled, trigger.zoneIds [yard]
  // alert C: speed trigger, filter zone { groupIds: [g] } → DELETE zone group g → C enabled, filters []
  // audit rows: 'alerts.replace' target A with { zoneRemoved: depot, enabled: false },
  //             target C with { zoneGroupRemoved: g, enabled: true }
});
```

`refusal(body)` is the local helper the existing refusal test uses (or POST and read `error`); `depot`, `yard`, `g` are made in the test. The `FS_ALERT_ZONES` cap is checked as `'trigger: at most 1000 zone ids and 1000 zone group ids'` with `limits.alertParts.zones` overridden through `vi.spyOn` or the module's existing override pattern, if one exists in the file; otherwise skip that one assertion.

In `mcp/alerts.test.ts`: `it('saves a zone alert through save_alert')`, expecting the tool to answer ok and `list_alerts` to show `trigger: 'zone'`.

- [ ] **Step 2: Run them to see them fail**

Run: `cd apps/server && npx vitest run src/routes/alerts.test.ts src/mcp/alerts.test.ts --no-file-parallelism`
Expected: FAIL. The body is refused at parse (`trigger.kind: Invalid input`), and the delete leaves the alerts unchanged.

- [ ] **Step 3: Add `zoneCondition` to the contract**, then regenerate: `pnpm --filter @fleetsight-core/contract openapi && pnpm check --write && pnpm mobile-types`.

- [ ] **Step 4: Add `zones: num('FS_ALERT_ZONES', 1000)` to `shapeLimits.alertParts`** with the comment "Zone ids and zone group ids, each list on its own."

- [ ] **Step 5: Validate zones in `validate.ts`**
  - `missingOf`'s `table` also takes `typeof zone | typeof zoneGroup`.
  - New `async function zoneError(where: string, one: AlertZone): Promise<string | undefined>`. Checks in order: no id in either list → `${where}: a zone condition needs a zone or a zone group`; over `limits.alertParts.zones` in either list → `${where}: at most N zone ids and N zone group ids`; missing zone → `${where}.zoneIds: no zone with id X`; missing group → `${where}.groupIds: no zone group with id X`. Called from `conditionError` for `kind === 'zone'`. Dedupe both lists in the saved draft as `units` are deduped.
  - The `unread` rule (`:238`) lets `zone` pass beside any trigger: `one.kind !== 'schedule' && one.kind !== 'zone' && !moment`.
  - After it: `data.trigger.kind === 'zone'` with a zone filter at index i → `filters.${i}: a zone trigger takes no zone filter`.
  - The connection rule already refuses every filter.

- [ ] **Step 6: Write `forgetZone` in `store.ts`, mirroring `forgetScope`.** Select alerts where `trigger->>'kind' = 'zone'` or `filters @> '[{"kind":"zone"}]'`, then keep in JS those naming the ref in the matching list (`zoneIds` for `{ zoneId }`, `groupIds` for `{ groupId }`). Strip the ref from the trigger and from every zone filter. Drop a zone filter left with no ids. When a zone trigger is left with no ids, set `enabled: false`, and if the alert was on, `dropEngine(id, false)` and `cancelOwed(firingsOf_(id))`, all inside `serially(() => db.transaction(...))`. Answer `{ id, enabled }` per alert changed. If `store.ts` passes 350 lines, move `forgetPerson`, `forgetScope` and `forgetZone` into `domain/alerts/forget.ts`, exporting `dropEngine` and `firingsOf_` from `store.ts` for it; `index.ts` re-exports `forget.ts`.

- [ ] **Step 7: Call it on delete.** In `routes/zones.ts` and `mcp/writes/zones.ts`, after the `zones.delete` audit: `for (const one of await forgetZone({ zoneId: gone.id })) await audited(…, 'alerts.replace', one.id, { zoneRemoved: gone.id, enabled: one.enabled })`. Do the same in `routes/zoneGroups.ts` and `mcp/writes/zoneGroups.ts` with `{ groupId }` and `zoneGroupRemoved`, as `routes/unitGroups.ts:41` does.

- [ ] **Step 8: Run tests, check, types and line count**

Run: `cd apps/server && npx vitest run src/routes/alerts.test.ts src/mcp/alerts.test.ts src/routes/zones.test.ts src/routes/zoneGroups.test.ts src/routes/contract.test.ts src/routes/drift.test.ts --no-file-parallelism && cd ../.. && pnpm check && pnpm -r type-check && pnpm max-lines`
Expected: all PASS, no output from max-lines.

- [ ] **Step 9: Commit**

```bash
git add packages/contract apps/server/src/config/shapeLimits.ts apps/server/src/domain/alerts apps/server/src/routes apps/server/src/mcp mobile/src/api/schema.ts
git commit -m "Alerts take a zone trigger and filter, and forget a deleted zone" -m "<why: the shape and its checks come before the engine reads it; a deleted zone or group strips itself as a deleted unit does, an emptied trigger switches the alert off, an emptied filter goes>" -m "Checked: <commands and results>"
```

---

### Task 2: The engine runs a zone trigger and names the zone in each firing

**Files:**

- Create: `apps/server/src/adapters/engine/alertZones.ts`, test `apps/server/src/adapters/engine/alertZones.test.ts`
- Create: `apps/server/src/domain/alerts/places.ts`, test `apps/server/src/domain/alerts/zones.test.ts`
- Modify: `apps/server/src/adapters/engine/zones.ts` (add `zoneMembers`), `adapters/engine/index.ts` (export `alertZones.ts`)
- Modify: `apps/server/src/adapters/engine/alerts.ts:127-195`
- Modify: `apps/server/src/adapters/engine/context.ts:90-123`
- Modify: `apps/server/src/domain/alerts/fire.ts:34-48` (`Firing`), `:57-67` (`triggerOf`), `:90-123` (`startOf`), `:207-226` (`fireTransitions`)
- Modify: `apps/server/src/domain/alerts/values.ts:60-64`
- Test: `apps/server/src/domain/alerts/act.test.ts`

**Interfaces:**

- Consumes: `AlertZone` (Task 1).
- Produces:

  ```ts
  // adapters/engine/zones.ts
  export async function zoneMembers(): Promise<Map<string, string[]>>; // zone group id → zone ids
  // adapters/engine/alertZones.ts
  export function placeIds(place: Pick<AlertZone, 'zoneIds' | 'groupIds'>, members: Map<string, string[]>): string[]; // deduped, zoneIds first
  export const hasPlace: (row: Pick<AlertRow, 'trigger' | 'filters'>) => boolean;
  export function partitionOf(t: Pick<Transition, 'id' | 'type' | 'vehicleId'>): string; // '' when none
  export function withAlertZones(own: Map<string, EngineGeofenceShape[]>, wanted: Map<string, Set<string>>, rows: ZoneRow[]): Map<string, EngineGeofenceShape[]>;
  export async function geofencesFor(unitIds: string[]): Promise<Map<string, EngineGeofenceShape[]>>;
  // adapters/engine/alerts.ts
  export function alertCalculator(row, slug, base, zone: string, members: Map<string, string[]> = new Map()): CalculatorDocument | undefined;
  export function alertsLayer(rows, base, zone: string, members: Map<string, string[]> = new Map()): ProfileLayer;
  // domain/alerts/places.ts
  export type PlaceContext = { members: Map<string, string[]>; zones: ZoneRow[] };
  export async function placeContext(): Promise<PlaceContext>; // zoneMembers() + zoneRows()
  export function zoneAt(lat: number | null | undefined, lon: number | null | undefined, ids: string[], ctx: PlaceContext): ZoneRow | undefined;
  export function placeOf(f: Firing, trigger: AlertZone, ctx: PlaceContext): Firing | null;
  export async function placeFirings(firings: Firing[]): Promise<Firing[]>;
  // domain/alerts/fire.ts
  Firing.place?: { zoneId: string | null; zone: string };
  ```

  A firing's trigger carries `zone` (the name, `''` when none) for every zone-trigger firing, and `zoneId` only for `inside: true`.

- [ ] **Step 1: Write the failing pure tests** in `alertZones.test.ts`:

```ts
it('reads the partition out of a transition id as the engine writes it', () => {
  const t = {
    type: 'alert-abc:start',
    vehicleId: 'unit1',
    id: 'alert-abc:start:unit1:3f0c1d2e-0000-4000-8000-000000000001:2026-05-04T08:00:00.000Z',
  };
  expect(partitionOf(t)).toBe('3f0c1d2e-0000-4000-8000-000000000001');
  expect(partitionOf({ ...t, id: 'alert-abc:start:unit1::2026-05-04T08:00:00.000Z' })).toBe('');
});
it('expands groups to their zones, once each', () => {
  expect(placeIds({ zoneIds: ['a'], groupIds: ['g'] }, new Map([['g', ['a', 'b']]]))).toEqual([
    'a',
    'b',
  ]);
});
it('builds inside as one geofence partition per zone and outside as one selector over all', () => {
  const inside = alertCalculator(
    row({ kind: 'zone', zoneIds: ['a'], groupIds: ['g'], inside: true }),
    'alert-x',
    {},
    'UTC',
    members,
  );
  expect(inside?.partitionBy).toEqual({ type: 'geofence' });
  expect(inside?.selectors).toEqual([{ type: 'geofence', geofences: [], inside: true }]);
  const outside = alertCalculator(row({ ...same, inside: false }), 'alert-x', {}, 'UTC', members);
  expect(outside?.partitionBy).toBeNull();
  expect(outside?.selectors).toEqual([{ type: 'geofence', geofences: ['a', 'b'], inside: false }]);
  expect(outside?.behavior.minActiveS).toBe(longerThan(forAtLeastS)); // 601 for 600
});
it('makes nothing for a zone trigger whose zones expand to none', () => {
  expect(
    alertCalculator(
      row({ kind: 'zone', zoneIds: [], groupIds: ['empty'], inside: false }),
      'alert-x',
      {},
      'UTC',
      new Map(),
    ),
  ).toBeUndefined();
});
it('adds an alert zone to a unit the zone is not scoped to, once', () => {
  // own: unit1 → [a]; wanted: unit1 → {a, b}, unit2 → {b} ⇒ unit1 [a, b], unit2 [b]
});
```

`row(trigger)` builds `Pick<AlertRow, 'name'|'level'|'trigger'|'timing'|'filters'>` with `timing.forAtLeastS: 600`, `ignoreUnderS: 30`. The engine accepts the document: `resolveProfile('calculators', [CALCULATORS_LAYER, { scope: 'VEHICLE', id: 'alerts', config: { 'alert-x': inside } }])` does not throw.

- [ ] **Step 2: Write the failing integration tests** in `domain/alerts/zones.test.ts`. Copy the `fixes`, `send`, `unit` and `made` helpers from `firings.test.ts`, with a `fixes` variant that takes `latAt(second)`. Make circle zones by inserting `zone` rows (UUID ids via `randomUUID()`, `kind: 'circle'`, `radiusM: 200`) with names `Depot`, `Yard`, `Shop`.

```ts
it('fires one episode per zone entered, naming each, and pairs each end with its own start', async () => {
  // Depot and Yard overlap; the unit drives Depot → overlap → Yard → out
  // seen: start Depot, start Yard, end Depot, end Yard; every trigger.zone is the name,
  // and each end's trigger.zoneId equals its start's
});
it('never fires for a zone the alert does not name, though the unit stands in it', async () => {
  // alert on Depot; Shop overlaps Depot and is scoped to every unit; only Depot firings
});
it('fires outside all the zones once, its end naming the zone re-entered', async () => {
  // inside: false over Depot and Yard; start in Depot → out → into Yard
  // seen: start (trigger.zone ''), end (trigger.zone 'Yard'); no zoneId on either
});
it('watches a zone scoped to another unit group, so outside does not fire while inside it', async () => {
  // Depot.unitGroups = ['other']; unit not in 'other'; inside: false; unit stays in Depot → no firing
});
it('reads a zone group as its zones at the batch', async () => {
  // groupIds: [g] with Depot → start Depot; Yard added to g between batches → entering Yard fires Yard
});
it('names the zone at fire time, so a rename later leaves the firing as it was', async () => {
  // fire in Depot, rename to Depot 2, firing trigger.zone stays 'Depot'
});
```

In `act.test.ts`: `it('fills {zone} from the firing and leaves it empty without one')`. A `fired(id, { zone: 'Depot', zoneId: 'z' })` with note `'At {zone}'` makes the card note `'At Depot'`. The existing `'{unit} at {speed}{zone}'` letter still reads `'Van 7 at 97 km/h'`.

- [ ] **Step 3: Run them to see them fail**

Run: `cd apps/server && npx vitest run src/adapters/engine/alertZones.test.ts src/domain/alerts/zones.test.ts src/domain/alerts/act.test.ts --no-file-parallelism`
Expected: FAIL. The imports are missing and the zone alerts fire nothing.

- [ ] **Step 4: Implement `zoneMembers`** (one select of `zoneGroupZone`) and the pure functions in `alertZones.ts`. `partitionOf` strips `${t.type}:${t.vehicleId}:` from the id and takes the text up to the next `:`. Comment it as pinned to the engine's `slug:edge:vehicle:partition:iso` id. `withAlertZones` appends `geofenceOf(row)` for each wanted id not already in the unit's list. `geofencesFor(unitIds)` = `zonesFor(unitIds)`. When `alertsFor(unitIds)` holds a row with `hasPlace`, it also builds `wanted` per unit from `placeIds` over each covering row's zone trigger and zone filters, using `zoneMembers()` and `zoneRows()`.

- [ ] **Step 5: Add the zone branch to `alertCalculator`**, before the `follows` branch:
  - `ids = placeIds(trigger, members)`. With `ids` empty, return `undefined`.
  - `inside: true`: `{ ...common, partitionBy: { type: 'geofence' }, selectors: [{ type: 'geofence', geofences: [], inside: true }, ...schedules] }`. An empty list makes the engine test the partition's own zone. Partitions of zones the alert does not name are dropped at fire (`placeOf`); comment that.
  - `inside: false`: `partitionBy: null`, selectors `[{ type: 'geofence', geofences: ids, inside: false }, ...schedules]`.
  - Behavior for both is that of the expression branch (`minActiveS: longerThan(forAtLeastS)`, `maxInactiveS: ignoreUnderS`).
  - `alertsLayer` passes `members` through.
  - In `context.ts` `profiles`, load `zoneMembers()` only when a covering row `hasPlace`, as `installZone` is loaded only when scheduled.
  - `geofences` returns `geofencesFor(unitIds)`.

- [ ] **Step 6: Implement `places.ts` and wire it into `fire.ts`**
  - `zoneAt` answers the first zone of `ids`, in that order, whose `geofenceOf(row)` holds the point by `isPointInGeofence`. A null lat or lon answers `undefined`.
  - `placeOf`, `inside: true`: `id = partitionOf(f.t)`. When `id` is not in `placeIds(trigger, ctx.members)` answer `null`; otherwise `{ ...f, place: { zoneId: id, zone: name ?? '' } }`.
  - `placeOf`, `inside: false`: a start is `{ zoneId: null, zone: '' }`; an end is `{ zoneId: null, zone: zoneAt(f.t.lat, f.t.lon, ids, ctx)?.name ?? '' }`.
  - `placeFirings` reads `alertRows()` and passes through every firing whose alert has no zone trigger. It loads `placeContext()` only when one has, and drops the `null`s.
  - `fireTransitions` calls `writeFirings(await placeFirings(mine), …)`.
  - `triggerOf` spreads `zone`, and `zoneId` when not null, from `f.place` over what it builds today.
  - `startOf`'s engine branch adds `sql\`${alertFiring.trigger} ->> 'zoneId' = ${f.place.zoneId}\``when`f.place?.zoneId`.

- [ ] **Step 7: `{zone}` in `values.ts`**: `if (typeof t.zone === 'string' && t.zone !== '') values.zone = t.zone;`

- [ ] **Step 8: Run the tests and the alert suite**

Run: `cd apps/server && npx vitest run src/adapters/engine src/domain/alerts src/jobs/firings.test.ts --no-file-parallelism && cd ../.. && pnpm check && pnpm -r type-check && pnpm max-lines`
Expected: all PASS.

- [ ] **Step 9: Commit** with the subject "A zone trigger fires per zone entered and names the zone it fired for". The body says why partitions are filtered at fire (the engine partitions by every geofence holding the fix) and why the alert's zones join each covered unit's geofences. The trailers end with `Checked:`.

---

### Task 3: A zone filter beside any trigger, and the test over history with zones

**Files:**

- Modify: `apps/server/src/adapters/engine/alerts.ts` (add `zoneSelector`; selectors in both branches)
- Modify: `apps/server/src/domain/alerts/moments.ts:47-52` (`StateAt`), `:145-201` (`firingOf`), `:210-250` (`momentFirings`)
- Modify: `apps/server/src/domain/ingest/momentState.ts:12-31`
- Modify: `apps/server/src/adapters/engine/memory.ts:23` (`memoryFeeder`), `:71-84` (`draftProfile`)
- Modify: `apps/server/src/domain/alerts/history.ts:46-83`, `apps/server/src/domain/alerts/judge.ts:50-53`
- Test: `apps/server/src/adapters/engine/alertZones.test.ts`, `apps/server/src/domain/alerts/zones.test.ts`, `apps/server/src/domain/alerts/moments.test.ts`, `apps/server/src/domain/alerts/history.test.ts`

**Interfaces:**

- Consumes: `placeIds`, `hasPlace`, `PlaceContext`, `placeContext`, `zoneAt`, `placeOf`, `zoneMembers`, `geofenceOf` (Task 2).
- Produces:

  ```ts
  export function zoneSelector(place: Pick<AlertZone, 'zoneIds' | 'groupIds' | 'inside'>, members: Map<string, string[]>): Selector;
  // { type: 'geofence', geofences: placeIds(place, members), inside: place.inside }
  export type StateAt = (vehicleId: string, at: Date, refs: { ref: string; changed: boolean }[], fix: boolean)
    => Promise<Record<string, number | string | null>>; // fix true reads the nearest fix's speed, lat and lon
  export function memoryFeeder(profile: ResolvedProfile<'calculators'>, extra: EngineGeofenceShape[] = []): Feeder;
  export async function draftProfile(vehicleId, draft, zone: string, members: Map<string, string[]> = new Map());
  ```

- [ ] **Step 1: Write the failing tests**

`alertZones.test.ts`:

```ts
it('adds a zone filter to a state trigger as one more geofence selector', () => {
  const made = alertCalculator(
    row({ kind: 'speed', test: 'above', above: 90 }, [
      { kind: 'zone', zoneIds: ['a'], groupIds: [], inside: false },
    ]),
    'alert-x',
    {},
    'UTC',
    new Map(),
  );
  expect(made?.selectors).toContainEqual({ type: 'geofence', geofences: ['a'], inside: false });
});
```
`zones.test.ts`: `it('holds a speed trigger to a zone filter, speeding outside the zone firing nothing')`.

`moments.test.ts` (an event with `lat`/`lon` inside or outside a circle `Depot`):

```ts
it('checks a zone filter at the event's fix, and an event with no fix holds neither side', async () => {
  // inside filter: event in Depot fires and its trigger.zone is 'Depot'; event outside fires nothing
  // outside filter: event outside fires; event with lat/lon null fires for neither alert
});
it('reads the fix nearest a camera moment for its zone filter', async () => { /* stored fix in Depot, camera storage start → fires */ });
```
`history.test.ts`:

```ts
it('tests a zone alert over stored fixes, naming each zone, writing nothing', async () => {
  // stored fixes through Depot; testAlert(draft with zone trigger inside: true) → start and end, trigger.zone 'Depot'
});
it('judges an end by the start of its own zone', () => {
  // judge([start A t0, start B t1, end A t2 (zoneId A, began t0)], capPerDay 1) → end A 'fired' as start A, start B 'capped'
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd apps/server && npx vitest run src/adapters/engine/alertZones.test.ts src/domain/alerts/zones.test.ts src/domain/alerts/moments.test.ts src/domain/alerts/history.test.ts --no-file-parallelism`
Expected: FAIL.

- [ ] **Step 3: State triggers.** `alertCalculator` builds `places = row.filters.flatMap(one => one.kind === 'zone' ? [zoneSelector(one, members)] : [])` beside `schedules` and appends it in the `follows` and expression branches. An empty list means "inside none" (never holds) or "outside none" (always holds), which is what the words say, so it is left as is.

- [ ] **Step 4: Moments.**
  - Rename `StateAt`'s fourth parameter to `fix`. In `momentState.ts`, when `fix` is true, also set `out.lat` and `out.lon` from the same nearest row.
  - In `momentFirings`, ask for the fix when an event lacks its own speed and has a speed filter, or when a moment without its own position (a camera moment, or an event with null lat or lon) has a zone filter. Load `placeContext()` once per call, the first time a zone filter is held.
  - `holds` for `kind === 'zone'`: position = the event's `lat`/`lon`, else `values.lat`/`values.lon`. With no position, answer false. Otherwise `found = zoneAt(lat, lon, placeIds(one, ctx.members), ctx)`, and the filter holds when `inside ? found !== undefined : found === undefined`.
  - `firingOf(row, moment, zone?: string)` adds `zone` to the trigger when an inside zone filter held.

- [ ] **Step 5: Test over history.**
  - `draftProfile` passes `members` to `alertCalculator`.
  - `memoryFeeder`'s context overrides `geofences(ids)` to `withAlertZones(await jobContext.geofences(ids), new Map(ids.map(id => [id, new Set(extra.map(g => g.id))])), …)`, or an equivalent merge by id.
  - `fromFixes`, when `hasPlace(draft)`: load `placeContext()`, pass `members` to `draftProfile`, and pass the draft's zones (`placeIds` over trigger and zone filters, as `geofenceOf` rows) to `memoryFeeder`. For a zone trigger, map each `{ t, ...named }` through `placeOf(…, draft.trigger, ctx)` and skip `null` before `candidateOf`.
  - In `judge`, the start an end pairs with also matches `f.trigger.zoneId === c.trigger.zoneId`.

- [ ] **Step 6: Run the tests and the alert and ingest suites**

Run: `cd apps/server && npx vitest run src/adapters/engine src/domain/alerts src/domain/ingest --no-file-parallelism && cd ../.. && pnpm check && pnpm -r type-check && pnpm max-lines`
Expected: all PASS (including `domain/ingest/batchCost.test.ts`, whose query count must not grow for alerts without zones).

- [ ] **Step 7: Commit** with the subject "A zone filter holds alerts to a place, and a test over history reads zones". The body says why a moment reads the zone by point at its fix while a state uses the engine selector. The trailers end with `Checked:`.

---

### Task 4: The console picks zones for a trigger and a filter (ux-ui agent)

Dispatch to the `ux-ui` agent. It loads the frontend-design skill and checks the panel in a browser with playwriter in its own new tab.

**Files:**

- Create: `apps/web/src/screens/settings/Alerts/zone.tsx`
- Modify: `apps/web/src/screens/settings/Alerts/model.ts`, `model.test.ts`
- Modify: `apps/web/src/screens/settings/Alerts/rows.tsx`: receives `ManyRow`, moved from `condition.tsx:48-86`, so `zone.tsx` and `condition.tsx` both import it without a cycle
- Modify: `apps/web/src/screens/settings/Alerts/condition.tsx` (`TriggerRows`), `parts.tsx:164-182` (`FilterRows`), `parts.tsx:196-205` (`FILTER_ICON`, `FILTER_NAME`)
- Modify: `apps/web/src/screens/settings/Alerts/panel.tsx:209`, `index.tsx:98`, `apps/web/src/screens/unit/alerts.tsx:37`, `firings.tsx` (columns), `test.tsx` (columns)
- Modify: `apps/web/messages/settings/en.json`

**Interfaces:**

- Consumes: `AlertZone`, the zone variants of `AlertCondition` and `AlertFilter` (Task 1); firing `trigger.zone` (Task 2).
- Produces:

  ```ts
  // model.ts
  export type Places = Map<string, string>; // zone and zone group ids → names
  export function placeText(p: Pick<AlertZone, 'zoneIds' | 'groupIds' | 'inside'>, places: Places): string;
  export function triggerText(c: AlertCondition, places: Places = new Map()): string;
  export function conditionText(trigger, timing, edges, places: Places = new Map()): string;
  export function filterText(f: AlertFilter, places: Places = new Map()): string;
  // zone.tsx
  export function usePlaces(): { zones: { value: string; label: string }[]; groups: { value: string; label: string }[]; names: Places };
  export function ZoneRows<T extends AlertZone | Extract<AlertFilter, { kind: 'zone' }>>(props: { value: T; onChange: (next: T) => void; disabled: boolean }): JSX.Element;
  ```

- [ ] **Step 1: Write the failing model tests** in `model.test.ts`:

```ts
describe('a zone trigger', () => {
  it('starts inside with no zone, and Save waits for one', () => {
    expect(triggerOf('zone')).toEqual({ kind: 'zone', zoneIds: [], groupIds: [], inside: true });
    expect(bodyOf({ ...blank(), name: 'Depot', trigger: triggerOf('zone') })).toBeNull();
  });
  it('takes a schedule but no zone filter, and other triggers take a zone filter', () => {
    expect(filterKindsOf('zone')).toEqual(['schedule']);
    expect(filterKindsOf('trip')).toEqual(['schedule', 'zone']);
    expect(filterKindsOf('event')).toEqual(['speed', 'sensor', 'schedule', 'zone']);
    expect(filterKindsOf('connection')).toEqual([]);
  });
  it('reads as inside or outside the zones by name', () => {
    const places = new Map([
      ['a', 'Depot'],
      ['b', 'Yard'],
      ['g', 'Sites'],
    ]);
    expect(
      triggerText({ kind: 'zone', zoneIds: ['a'], groupIds: ['g'], inside: true }, places),
    ).toBe('Inside Depot, Sites');
    expect(
      filterText({ kind: 'zone', zoneIds: ['a', 'b'], groupIds: [], inside: false }, places),
    ).toBe('Outside Depot, Yard');
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @fleetsight-core/web exec vitest run src/screens/settings/Alerts/model.test.ts`
Expected: FAIL.

- [ ] **Step 3: Model.**
  - `TRIGGER_KINDS` puts `'zone'` second, after `'speed'`; `TRIGGER_NAME.zone = m.settings_select_trigger_zone`.
  - `filterKindsOf`: `[]` for connection. Otherwise `[...(moment ? ['speed', 'sensor'] : []), 'schedule', ...(kind === 'zone' ? [] : ['zone'])]`.
  - `triggerOf('zone')` and `filterOf('zone')` both answer `{ kind: 'zone', zoneIds: [], groupIds: [], inside: true }`.
  - `bodyOf` returns null when the zone trigger or a zone filter names no id.
  - `placeText` lists the names of the ids `places` knows through `few()`, with new messages `settings_text_alert_inside_zones: "Inside {zones}"` and `settings_text_alert_outside_zones: "Outside {zones}"`. When no name is known it reads `common_term_zones`.

- [ ] **Step 4: Rows.**
  - Move `ManyRow` to `rows.tsx`.
  - `ZoneRows` is: `ManyRow` zones (label `common_term_zones`, options `usePlaces().zones`), `ManyRow` zone groups (label new `settings_field_zone_groups: "Zone groups"`), and a `SegmentRow` for Inside or Outside (`settings_select_inside` / `settings_select_outside`, label new `settings_field_where: "Where"`). Its icon is the one the Zones screen uses.
  - `usePlaces` reads `useLoad<Zones>('/zones')` and `useZoneGroups()`.
  - `TriggerRows` renders `ZoneRows` for `kind === 'zone'`. `FilterRows` renders it for a zone filter.
  - `FILTER_ICON.zone` and `FILTER_NAME.zone` (`settings_select_filter_zone: "Zone"`).

- [ ] **Step 5: Texts and columns.**
  - `panel.tsx` passes `usePlaces().names` to `filterText`; `index.tsx` and `screens/unit/alerts.tsx` pass it to `conditionText`.
  - `firings.tsx` and `test.tsx` gain a column `zone` (header new `settings_table_zone: "Zone"`, `hide: 'sm'`) whose cell is `typeof f.trigger.zone === 'string' ? f.trigger.zone : ''`. The column shows only when a listed firing carries a zone.
  - `panel.tsx` must stay ≤ 350 lines.

- [ ] **Step 6: Check in the browser.** Use a demo fleet with two zones and a zone group. Make a zone alert, inside, Depot plus a group: Save enables once a zone is picked, and the table reads "Inside Depot, …". Add a zone filter to a speed alert. Confirm Zone is not offered as a filter for a zone trigger, and that the panel auto-applies.

- [ ] **Step 7: Verify**

Run: `pnpm check && pnpm -r type-check && pnpm max-lines && pnpm --filter @fleetsight-core/web exec vitest run && pnpm --filter @fleetsight-core/web build`
Expected: all PASS.

- [ ] **Step 8: Commit** with the subject "The alert panel picks zones for a trigger and a filter". The trailers end with `Checked:`.

---

### Task 5: Docs, an end-to-end check, and the whole suite

**Files:**

- Modify: `plugin/skills/fleetsight/SKILL.md:58` (the `save_alert` row)
- Modify: `apps/server/src/mcp/writes/alerts.ts:68` (the `save_alert` describe sentence)
- Modify: `apps/web/e2e/alerts.e2e.ts`

**Interfaces:**

- Consumes: everything above. No new tool, so the README's tool count is unchanged.

- [ ] **Step 1: Docs.**
  - The `save_alert` row in SKILL.md names the zone trigger and filter: `trigger` of kind `zone` (`zoneIds` from `list_zones`, `groupIds` from `list_zone_groups`, `inside`), and a zone filter beside any trigger but a connection or a zone.
  - The describe sentence in `mcp/writes/alerts.ts` adds: "Zones come from `list_zones` and `list_zone_groups`; a zone filter goes with any trigger but a connection or a zone, and `{zone}` fills a template with the zone fired for."
  - Run `cd apps/server && npx vitest run src/mcp/surface.test.ts --no-file-parallelism`. Expected: PASS.

- [ ] **Step 2: End-to-end** (cheap: one test on the existing demo stand). In `alerts.e2e.ts`, write `test('a zone alert is made from the panel and reads inside its zone')`. It makes a zone through the API, opens Settings → Alerts, picks the Zone trigger and the zone, names the alert, and expects the row text `Inside <zone name>`. It then deletes the alert through the API.
      Run: `pnpm --filter @fleetsight-core/web e2e -- alerts`. Expected: PASS.

- [ ] **Step 3: The whole suite**

Run: `pnpm check && pnpm -r type-check && pnpm max-lines && pnpm mobile-types && pnpm -r test && pnpm --filter @fleetsight-core/web build`
Expected: all PASS; `git status` shows no change to `openapi.json` or the mobile types after the regeneration.

- [ ] **Step 4: Commit** with the subject "The skill and the save_alert tool describe zone alerts". The trailers end with `Checked:`, naming every command in Step 3 and its result.

---

## Self-review

- **Spec coverage.**
  - Goal 1 (zone trigger, both `inside` cases, timing) is Task 2.
  - Goal 2 (zone filter for states and moments) is Task 3.
  - Goal 3 (`{zone}` stored at fire time, in templates and webhook `values`, which uses `valuesOf`) is Task 2.
  - Goal 4 (test over history, MCP) is Tasks 3 and 1.
  - The anti-goals (outside firing on save, a deleted zone) are Review Focus 2 and 3 and Task 1.
  - Decisions: group expansion per batch (Task 2, `zoneMembers` per `profiles` call), partition naming (Task 2), alert zones in geofences (Task 2), forget on delete (Task 1), validation and `FS_ALERT_ZONES` (Task 1), console (Task 4).
  - "The Then list" is read as the firings and test lists, which gain a Zone column.
- **Left out on purpose.**
  - A state trigger with a zone filter does not store a zone name: the selector says only "inside one of them".
  - Line crossing, dwell reports and zone-scope exclusion are non-goals.
- **Type consistency.** `placeIds`, `PlaceContext`, `placeOf`, `zoneAt`, `Firing.place`, and `members: Map<string, string[]>` are named the same way in Tasks 2 and 3. `AlertZone` comes from the contract in Tasks 1, 2 and 4.
