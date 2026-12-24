// Live fixes fed while a unit's recompute waits are judged once: the recompute writes what it
// derives again for them without acting, and a recompute under way still holds the unit.
import { randomUUID } from 'node:crypto';
import type { AlertAction, AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, interval, vehicle, zone } = await import(
  '../../db/schema.js'
);
const { limits } = await import('../../config/limits.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const { pendingReplays, requestReplay, runReplays } = await import(
  '../../adapters/engine/index.js'
);
const { runSweeps } = await import('../../jobs/intervals.js');
const { asc, eq, inArray } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const LON = 18.06;

/// A fix every 10 s from `a` to `b`, at the speed and latitude given.
const deviceIdent = (id: string) => `ident-${id}`;

function fixes(
  id: string,
  a: number,
  b: number,
  speedAt: (s: number) => number,
  latAt: (s: number) => number = (s) => 59.33 + s / 100_000,
) {
  const out: IngestPosition[] = [];
  for (let s = a; s <= b; s += 10)
    out.push({
      ident: deviceIdent(id),
      timestamp: at(s).toISOString(),
      receivedAt: at(s).toISOString(),
      'position.latitude': latAt(s),
      'position.longitude': LON,
      'position.speed': speedAt(s),
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true, 'engine.ignition.status': true },
    });
  return out;
}

async function send(positions: IngestPosition[]) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(newest + 5_000);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}
const unit = async (id: string) =>
  await db.insert(vehicle).values({ id, ident: deviceIdent(id), name: id });

const TASK = { kind: 'task', assignee: null, note: '' } as const;
async function made(body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>) {
  const saved = await saveAlert(
    { name: 'Test', level: 'high', actions: [TASK], edges: ['start', 'end'], ...body },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}

const firings = async (alertId: string) =>
  await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));
const seen = async (alertId: string) =>
  (await firings(alertId)).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);
const sparse = (id: string, fixesAt: [number, number][]) => {
  const out: IngestPosition[] = [];
  for (const [s, speed] of fixesAt)
    out.push({
      ident: deviceIdent(id),
      timestamp: at(s).toISOString(),
      receivedAt: at(s).toISOString(),
      'position.latitude': 59.33 + s / 10_000,
      'position.longitude': LON,
      'position.speed': speed,
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true, 'engine.ignition.status': true },
    });
  return out;
};
const acted = async (alertId: string) => {
  const ids = (await firings(alertId)).map((f) => f.id);
  return ids.length === 0
    ? 0
    : (await db.select().from(alertAction).where(inArray(alertAction.firingId, ids))).length;
};
const episodesOf = async (vehicleId: string, alertId: string) =>
  (await db.select().from(interval).where(eq(interval.vehicleId, vehicleId)))
    .filter((row) => row.type === `alert-${alertId}`)
    .sort((a, b) => a.begin.getTime() - b.begin.getTime())
    .map((row) => [
      row.vehicleId,
      row.type,
      row.begin.getTime() - START,
      row.end.getTime() - START,
    ]);

async function finish(vehicleId: string) {
  while ((await pendingReplays([vehicleId])).has(vehicleId)) await runReplays(new Date());
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('holds a unit whose recompute was asked again part way, so its start is acted once', async () => {
  await unit('midway');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 120, ignoreUnderS: 0 },
    units: { unitIds: ['midway'], groupIds: [] },
  });
  /// Speeding for 100 s, too short to start, then slow.
  await send(fixes('midway', 0, 300, (s) => (s <= 100 ? 100 : 50)));
  const chunk = limits.units.replayChunk;
  const turns = limits.units.replayChunksPerSweep;
  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  try {
    /// One chunk of a recompute, which leaves the engine's state at 30 s, inside the speeding.
    units.replayChunk = 4;
    units.replayChunksPerSweep = 1;
    await requestReplay('midway', new Date(0));
    await runReplays(new Date());
    expect((await pendingReplays(['midway'])).get('midway')?.next).toBeDefined();
    /// Asked again from before its cursor, as a second zone save does: the row starts over.
    await requestReplay('midway', new Date(0));
    await send(fixes('midway', 310, 600, () => 100));
    units.replayChunksPerSweep = turns;
    await finish('midway');
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  const starts = (await firings(id)).filter((f) => f.edge === 'start' && f.status === 'fired');
  expect(starts.length).toBe(1);
  expect(await acted(id)).toBe(1);
});

it('acts once on a zone entry a moved zone puts earlier than the live feed found it', async () => {
  await unit('moved');
  const depot = randomUUID();
  /// Ahead of the unit at first: it drives in at about 250 s.
  await db.insert(zone).values({
    id: depot,
    name: 'Depot',
    kind: 'circle',
    centerLat: 59.3345,
    centerLon: LON,
    radiusM: 200,
    colour: '#336699',
  });
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [depot], groupIds: [], inside: true },
    timing: { forAtLeastS: 0, ignoreUnderS: 0 },
    units: { unitIds: ['moved'], groupIds: [] },
  });
  const lat = (s: number) => 59.33 + s * 0.00001;
  await send(fixes('moved', 0, 150, () => 30, lat));
  /// Moved back, so the unit has been inside it since about 30 s; the save asks for a recompute.
  await db.update(zone).set({ centerLat: 59.3313 }).where(eq(zone.id, depot));
  await requestReplay('moved', new Date(0));
  await send(
    fixes(
      'moved',
      160,
      300,
      () => 30,
      () => lat(150),
    ),
  );
  expect((await seen(id)).filter(([, , status]) => status === 'fired')).toEqual([
    ['start', 160, 'fired'],
  ]);
  await finish('moved');
  /// Out of the zone at last, after the recompute: the end closes the start that was acted on.
  await send(
    fixes(
      'moved',
      310,
      500,
      () => 30,
      (s) => lat(150) + (s - 300) * 0.0001,
    ),
  );
  const rows = await firings(id);
  expect(rows.filter((f) => f.status === 'fired').map((f) => f.edge)).toEqual(['start', 'end']);
  expect(await acted(id)).toBe(2);
});

it('acts on a late batch that came in while the recompute waited, though it lies before live', async () => {
  await unit('buffer');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 30, ignoreUnderS: 0 },
    units: { unitIds: ['buffer'], groupIds: [] },
  });
  await send(fixes('buffer', 0, 90, () => 50));
  await requestReplay('buffer', new Date(0));
  /// Fed live, so the row learns the live feed judged up to 600 s.
  await send(fixes('buffer', 300, 600, () => 50));
  /// Buffered on the unit and sent late: a speeding run the live feed never saw.
  await send(fixes('buffer', 100, 250, (s) => (s <= 200 ? 100 : 50)));
  await finish('buffer');
  expect((await seen(id)).filter(([edge]) => edge === 'start')).toEqual([['start', 140, 'fired']]);
  expect(await acted(id)).toBe(2);
});

it('acts on a held-back episode though an old start never got its end', async () => {
  await unit('orphan');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 30, ignoreUnderS: 0 },
    units: { unitIds: ['orphan'], groupIds: [] },
  });
  /// A start from long ago whose end was never written.
  await db.insert(alertFiring).values({
    id: 'orphan-start',
    alertId: id,
    alertName: 'Test',
    level: 'high',
    vehicleId: 'orphan',
    unitName: 'orphan',
    key: `alert:${id}:orphan`,
    at: new Date(START - 3_600 * S),
    edge: 'start',
    trigger: {},
    status: 'fired',
  });
  await send(fixes('orphan', 0, 300, () => 50));
  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  try {
    /// From the epoch, as a zone save asks: the orphan lies inside what the recompute re-derives.
    await requestReplay('orphan', new Date(0));
    await send(fixes('orphan', 310, 400, () => 50));
    /// One chunk, so the recompute has begun and the next batch is held back for it.
    units.replayChunk = 4;
    units.replayChunksPerSweep = 1;
    await runReplays(new Date());
    await send(fixes('orphan', 410, 600, (s) => (s <= 500 ? 100 : 50)));
    units.replayChunksPerSweep = turns;
    await finish('orphan');
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  expect((await seen(id)).filter(([edge]) => edge === 'start')).toEqual([
    ['start', -3600, 'fired'],
    ['start', 450, 'fired'],
  ]);
});

it('pulls both edges of a late episode whose fixes arrive while the recompute waits', async () => {
  await unit('edges');
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 5,
    afterS: 10,
    quality: 'sd',
    mode: 'now',
  };
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 0, ignoreUnderS: 0 },
    units: { unitIds: ['edges'], groupIds: [] },
    edges: ['start', 'end'],
    actions: [video],
  });
  const base = 3 * 3_600;
  await send(fixes('edges', base + 200, base + 250, () => 40));
  const now = at(base + 300);
  vi.setSystemTime(now);
  await ingestBatch({
    gateway: 't',
    sentAt: now.toISOString(),
    positions: fixes('edges', 0, 100, (s) => (s <= 50 ? 100 : 40)).map((p) => ({
      ...p,
      receivedAt: now.toISOString(),
    })),
  });
  await send(fixes('edges', base + 310, base + 350, () => 40));
  vi.setSystemTime(at(base + 360));
  await finish('edges');

  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'late'],
    ['end', 50, 'late'],
  ]);
  for (const row of rows) {
    const actions = await db.select().from(alertAction).where(eq(alertAction.firingId, row.id));
    expect(actions.map((a) => [a.kind, a.status])).toEqual([['video', 'waiting']]);
  }
});

it('marks the live feed judged up to the last fix it kept, not a jump it dropped', async () => {
  await unit('jumpy');
  await send(fixes('jumpy', 0, 90, () => 50));
  await requestReplay('jumpy', new Date(0));
  await send(
    fixes(
      'jumpy',
      300,
      610,
      () => 50,
      (s) => (s === 610 ? 61 : 59.33 + s / 100_000),
    ),
  );
  expect((await pendingReplays(['jumpy'])).get('jumpy')?.live).toBe(at(600).toISOString());
});

/// A speed alert whose anchor over 0..10 s was too short to open it, an end a gap later, and a
/// late stream bridging the gap: the late fix's recompute walks back over the kept fixes to the
/// anchor, so the one episode is written live as it is over the whole history.
it('matches a full recompute for a speed alert over a late stream', async () => {
  await unit('latespeed');
  await db
    .update(vehicle)
    .set({ trip: { gapMinutes: 5, stillSeconds: 120 } })
    .where(eq(vehicle.id, 'latespeed'));
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 30, ignoreUnderS: 300 },
    units: { unitIds: ['latespeed'], groupIds: [] },
  });
  await send(
    sparse('latespeed', [
      [0, 120],
      [5, 120],
      [10, 120],
    ]),
  );
  await send(
    sparse('latespeed', [
      [330, 120],
      [335, 120],
      [340, 120],
    ]),
  );
  vi.setSystemTime(at(360));
  await ingestBatch({
    gateway: 't',
    sentAt: at(360).toISOString(),
    positions: sparse('latespeed', [
      [150, 120],
      [155, 120],
      [160, 120],
    ]).map((p) => ({
      ...p,
      receivedAt: at(360).toISOString(),
    })),
  });
  await finish('latespeed');
  await runSweeps(at(1000));
  const live = await episodesOf('latespeed', id);
  expect(live).toEqual([['latespeed', `alert-${id}`, 0, 340 * S]]);
  await requestReplay('latespeed', new Date(0));
  await finish('latespeed');
  await runSweeps(at(1000));
  expect(await episodesOf('latespeed', id)).toEqual(live);
});

/// A late fix completes a pending episode whose only kept fix was dropped for the trip gap before
/// it could open: without the kept-fix walk back the recompute starts at the late fix, never opens
/// the episode, and writes none, while the whole history writes the one from 0 to 40 s.
it('keeps a speed-alert episode completed by a late fix after a dropped pending run', async () => {
  await unit('latespeedchain');
  await db
    .update(vehicle)
    .set({ trip: { gapMinutes: 1 } })
    .where(eq(vehicle.id, 'latespeedchain'));
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 30, ignoreUnderS: 300 },
    units: { unitIds: ['latespeedchain'], groupIds: [] },
  });
  await send(sparse('latespeedchain', [[0, 95]]));
  await send(sparse('latespeedchain', [[120, 0]]));
  vi.setSystemTime(at(130));
  await ingestBatch({
    gateway: 't',
    sentAt: at(130).toISOString(),
    positions: sparse('latespeedchain', [[40, 95]]).map((p) => ({
      ...p,
      receivedAt: at(130).toISOString(),
    })),
  });
  await finish('latespeedchain');
  await runSweeps(at(1000));
  const live = await episodesOf('latespeedchain', id);
  expect(live).toEqual([['latespeedchain', `alert-${id}`, 0, 40 * S]]);
  await requestReplay('latespeedchain', new Date(0));
  await finish('latespeedchain');
  await runSweeps(at(1000));
  expect(await episodesOf('latespeedchain', id)).toEqual(live);
});

/// A late fix within the alert's ignore-under window but beyond the trip's still time merges two
/// neighbouring episodes. Without the alert window the recompute starts at the late fix, leaving
/// the closed episode before it and writing a second one, instead of the single 0..200 s episode a
/// full recompute gives.
it('merges episodes a late fix joins inside the alert ignore window, not the trip still time', async () => {
  await unit('latesplit');
  await db
    .update(vehicle)
    .set({ trip: { gapMinutes: 5, stillSeconds: 120 } })
    .where(eq(vehicle.id, 'latesplit'));
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 0, ignoreUnderS: 300 },
    units: { unitIds: ['latesplit'], groupIds: [] },
  });
  await send(sparse('latesplit', [[0, 95]]));
  await send(sparse('latesplit', [[400, 0]]));
  vi.setSystemTime(at(405));
  await ingestBatch({
    gateway: 't',
    sentAt: at(405).toISOString(),
    positions: sparse('latesplit', [[200, 95]]).map((p) => ({
      ...p,
      receivedAt: at(405).toISOString(),
    })),
  });
  await finish('latesplit');
  await runSweeps(at(1000));
  const live = await episodesOf('latesplit', id);
  expect(live).toEqual([['latesplit', `alert-${id}`, 0, 200 * S]]);
  await requestReplay('latesplit', new Date(0));
  await finish('latesplit');
  await runSweeps(at(1000));
  expect(await episodesOf('latesplit', id)).toEqual(live);
});
