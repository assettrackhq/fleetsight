// One alert, saved or a draft, run over one unit's stored history with its actions off: what would
// have fired. Everything is read and kept in memory; no firing, action, interval or state is written.
import type { AlertTest } from '@routly/contract';
import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import { rowsToMessages } from 'fleet-telematics-engine';
import {
  alertSlug,
  alertTransition,
  type CalculatorDocument,
  draftProfile,
  driverFeeder,
  dropJumps,
  engineContext,
  type Fix,
  feedHeard,
  feedVehicle,
  fixOf,
  gapMs,
  geofenceOf,
  hasPlace,
  heardRows,
  isHeard,
  jobContext,
  judgeStored,
  lastFixBefore,
  memoryFeeder,
  placeIds,
  placesOf,
  storedFixes,
  storedMessages,
  TEST_ALERT,
  type Transition,
  threadFeeder,
  tripSettingsOf,
  unplaceJumps,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { DAY_MS, SECOND_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { event, vehicle } from '../../db/schema.js';
import { installZone, readSettings } from '../settings/index.js';
import { alertDriverMatches, hasAlertDriverScope } from './drivers.js';
import { beganAt, type Firing, triggerOf } from './fire.js';
import { type Candidate, judge } from './judge.js';
import { type Moment, momentFirings } from './moments.js';
import { placeContext, placeOf } from './places.js';
import { getAlert } from './store.js';
import { type Draft, draftOf, type Refusal } from './validate.js';

type Unit = { id: string; ident: string } & Parameters<typeof tripSettingsOf>[0];

const candidateOf = (f: Firing): Candidate => ({
  at: f.t.timestamp,
  edge: f.edge,
  trigger: triggerOf(f),
  began: beganAt(f) ?? undefined,
});

/// A heard draft over every stored message, a fix or not, up to `to`: the same rule the live heard
/// thread runs.
async function fromHeard(unit: Unit, draft: Draft, from: Date, to: Date): Promise<Candidate[]> {
  const zone = draft.filters.some((one) => one.kind === 'schedule') ? await installZone() : 'UTC';
  const profile = await draftProfile(unit.id, { ...draft, id: TEST_ALERT }, zone);
  if (!profile) return [];
  const slug = alertSlug(TEST_ALERT);
  const feeder = threadFeeder(
    await driverFeeder(
      memoryFeeder(profile),
      new Map([[unit.id, [{ id: TEST_ALERT, trigger: draft.trigger, units: draft.units }]]]),
    ),
    (_id, kept) => kept === slug,
    true,
  );
  const settings = tripSettingsOf(unit);
  // Loaded here: the ingest module imports this one.
  const { engineInputs } = await import('../ingest/index.js');
  const found: Candidate[] = [];
  let next = from;
  let after = false;
  for (;;) {
    const rows = await storedMessages.chunk(unit.ident, next, after, limits.units.replayChunk, to);
    const inWindow = rows.filter((row) => Date.parse(row.timestamp) < to.getTime());
    const last = inWindow.at(-1);
    if (!last) break;
    const entry = {
      vehicleId: unit.id,
      organizationId: unit.id,
      messages: heardRows(inWindow).map((m) => ({ ...m, deviceId: unit.id })),
    };
    const read =
      (await engineInputs([entry], undefined, [draft], undefined, undefined, true))[0]?.messages ??
      [];
    const verdict = await judgeStored(unit.ident, entry.messages, gapMs(settings));
    const messages = unplaceJumps(read, verdict?.kept ?? []);
    const made = await feedHeard(
      entry,
      messages,
      [{ id: TEST_ALERT, trigger: draft.trigger, timing: draft.timing, units: draft.units }],
      settings,
      () => feeder,
    );
    for (const t of made) {
      const named = alertTransition(t.type);
      if (named?.alertId !== TEST_ALERT) continue;
      found.push(candidateOf({ t, ...named }));
    }
    if (inWindow.length < limits.units.replayChunk) break;
    next = new Date(last.timestamp);
    after = true;
  }
  return found;
}

/// The starts and ends the draft's calculator makes over the unit's stored fixes from `from` to
/// `to`, fed a chunk at a time through an engine that keeps everything in memory.
async function fromFixes(unit: Unit, draft: Draft, from: Date, to: Date): Promise<Candidate[]> {
  if (isHeard(draft)) return fromHeard(unit, draft, from, to);
  const schedules = draft.filters.some((one) => one.kind === 'schedule');
  const ctx = hasPlace(draft) ? await placeContext() : undefined;
  const zone = schedules ? await installZone() : 'UTC';
  const scoped =
    hasAlertDriverScope(draft.units) &&
    (draft.trigger.kind === 'speed' || draft.trigger.kind === 'sensor');
  const profile = await draftProfile(
    unit.id,
    scoped ? { ...draft, id: TEST_ALERT } : draft,
    zone,
    ctx?.members,
  );
  if (!profile) return [];
  /// The draft is not stored, so the unit's zones lack its own; the engine is handed them.
  const extra = ctx
    ? [...new Set(placesOf(draft).flatMap((p) => placeIds(p, ctx.members)))].flatMap((id) => {
        const row = ctx.zones.get(id);
        return row ? [geofenceOf(row)] : [];
      })
    : [];
  // Keep place filtering on the placed/fix feed; scoped alerts need the same evidence as placed live.
  const feeder = scoped
    ? await driverFeeder(
        memoryFeeder(profile, extra),
        new Map([[unit.id, [{ id: TEST_ALERT, trigger: draft.trigger, units: draft.units }]]]),
      )
    : memoryFeeder(profile, extra);
  const settings = tripSettingsOf(unit);
  // Loaded here: the ingest module imports this one.
  const { engineInputs } = await import('../ingest/index.js');
  const found: Candidate[] = [];
  let prior: Fix | undefined = await lastFixBefore(unit.ident, from);
  let next = from;
  let after = false;
  for (;;) {
    const rows = await storedFixes.chunk(unit.ident, next, after, limits.units.replayChunk);
    const inWindow = rows.filter((row) => Date.parse(row.timestamp) < to.getTime());
    const last = inWindow.at(-1);
    if (!last) break;
    const entry = {
      vehicleId: unit.id,
      organizationId: unit.id,
      messages: rowsToMessages(inWindow).map((m) => ({ ...m, deviceId: unit.id })),
    };
    const messages = (await engineInputs([entry], undefined, [draft]))[0]?.messages ?? [];
    // shortcut: a fix held back as a jump at a chunk's end is dropped, not carried as replay.ts
    // carries it; carry it if tests over long jumps disagree with live.
    const made: Transition[] = await feedVehicle({ ...entry, messages }, prior, settings, feeder);
    for (const t of made) {
      const named = alertTransition(t.type);
      if (named?.alertId !== TEST_ALERT) continue;
      const placed =
        ctx && draft.trigger.kind === 'zone'
          ? placeOf({ t, ...named }, draft.trigger, ctx, draft.edges.includes('start'))
          : { t, ...named };
      if (placed) found.push(candidateOf(placed));
    }
    const kept = dropJumps(messages, prior, gapMs(settings)).at(-1);
    prior = (kept && fixOf(kept)) ?? prior;
    if (inWindow.length < limits.units.replayChunk) break;
    next = new Date(last.timestamp);
    after = true;
  }
  return found;
}

/// The unit's stored events of the trigger's types, heard as the live moments hear them.
async function fromEvents(unit: Unit, draft: Draft, from: Date, to: Date): Promise<Candidate[]> {
  if (draft.trigger.kind !== 'event') return [];
  const rows = await db
    .select(columns(event))
    .from(event)
    .where(
      and(
        eq(event.vehicleId, unit.id),
        gte(event.occurredAt, from),
        lt(event.occurredAt, to),
        inArray(event.type, draft.trigger.types),
      ),
    )
    .orderBy(asc(event.occurredAt));
  const moments: Moment[] = rows.map((row) => ({
    kind: 'event',
    id: row.id,
    vehicleId: unit.id,
    at: row.occurredAt.toISOString(),
    type: row.type,
    channel: row.channel,
    speedKmh: row.speedKmh,
    lat: row.lat,
    lon: row.lon,
  }));
  const { stateAt } = await import('../ingest/index.js');
  const hearing = new Map([[unit.id, [{ ...draft, id: TEST_ALERT }]]]);
  return (await momentFirings(hearing, moments, stateAt)).map(candidateOf);
}

/// The unit's silences as the connectivity monitor finds them: each gap between stored messages
/// at least as long as the unit's silence, ended before `to`, and a silence still going at `to`.
async function fromSilences(unit: Unit, from: Date, to: Date): Promise<Candidate[]> {
  const config = (await engineContext.profiles('calculators', [unit.id])).get(unit.id)?.config as
    | Record<string, CalculatorDocument | undefined>
    | undefined;
  const monitor = config?.connectivity;
  if (!monitor?.isEnabled) return [];
  const least = Math.max(monitor.behavior.minActiveS, monitor.behavior.minDurationS);
  const firing = (edge: 'start' | 'end', timestamp: Date, data: Record<string, unknown>, at = {}) =>
    candidateOf({
      t: { id: '', type: `connectivity:${edge}`, vehicleId: unit.id, timestamp, data, ...at },
      alertId: TEST_ALERT,
      edge,
    });
  const found: Candidate[] = [];
  const silences = await jobContext.telemetry.silences(new Map([[unit.ident, from]]), least);
  for (const { begin, end } of silences.get(unit.ident) ?? []) {
    if (end >= to) continue;
    const duration = Math.round((end.getTime() - begin.getTime()) / SECOND_MS);
    found.push(firing('start', begin, {}), firing('end', end, { duration }));
  }
  const latest = (await jobContext.telemetry.latestPositions([unit.ident])).get(unit.ident);
  const lastAt = latest && new Date(latest.timestamp);
  if (
    lastAt &&
    lastAt >= from &&
    lastAt < to &&
    to.getTime() - lastAt.getTime() >= least * SECOND_MS
  )
    found.push(firing('start', lastAt, {}, { lat: latest.lat, lon: latest.lon }));
  return found;
}

/**
 * What the alert would have done on one unit over its last `days`, actions off. `alert` is a body
 * as a save takes it, or a saved alert's id, tested as it is stored. The window ends at `now` and
 * reaches back no further than the install keeps. Null when there is no such unit or alert.
 */
export async function testAlert(
  alert: unknown,
  unitId: string,
  days: number,
  now = new Date(),
): Promise<AlertTest | Refusal | null> {
  const { testDays, testMost } = limits.firings;
  if (!Number.isInteger(days) || days < 1 || days > testDays)
    return { error: `days: 1 to ${testDays}` };
  const [unit] = await db
    .select({ id: vehicle.id, ident: vehicle.ident, trip: vehicle.trip })
    .from(vehicle)
    .where(eq(vehicle.id, unitId));
  const body = typeof alert === 'string' ? await getAlert(alert) : alert;
  if (!unit?.ident || !body) return null;
  /// A test runs no action, so the body is checked with a task that reaches nobody in place of
  /// its own: a webhook needs no secret and footage no right to pull it.
  const draft = await draftOf(
    typeof body === 'object'
      ? { ...body, actions: [{ kind: 'task', assignee: null, note: '' }] }
      : body,
  );
  if ('error' in draft) return draft;
  /// A test asks what the alert would do, whether or not it is switched on now.
  draft.enabled = true;
  if (draft.trigger.kind === 'camera')
    return { error: 'a camera keeps no history of its health, so a camera alert cannot be tested' };

  const kept = (await readSettings()).retentionDays;
  const floor = kept >= 1 ? now.getTime() - kept * DAY_MS : 0;
  const from = new Date(Math.max(now.getTime() - days * DAY_MS, floor));
  const to = now;
  const kind = draft.trigger.kind;
  const found =
    kind === 'event'
      ? await fromEvents(unit, draft, from, to)
      : kind === 'connection'
        ? await fromSilences(unit, from, to)
        : await fromFixes(unit, draft, from, to);
  const zone = draft.timing.capPerDay === null ? 'UTC' : await installZone();
  const matching: Candidate[] = [];
  // Place-scoped rules also gate transitions by their driver, just as the live write path does.
  for (const one of found)
    if (!hasPlace(draft) || (await alertDriverMatches(draft.units, unit.id, one.at)))
      matching.push(one);
  const judged = judge(matching, draft, zone);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    firings: judged.slice(0, testMost).map((f) => ({ ...f, at: f.at.toISOString() })),
    total: judged.length,
    more: judged.length > testMost,
  };
}
