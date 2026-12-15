// Live fixes fed while a unit's recompute waits are judged once: the recompute writes what it
// derives again for them without acting, and a recompute under way still holds the unit.
import { randomUUID } from 'node:crypto';
import type { AlertBody, IngestPosition } from '@fleetsight-core/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, vehicle, zone } = await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const { pendingReplays, requestReplay, runReplays } = await import(
  '../../adapters/engine/index.js'
);
const { asc, eq, inArray } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const LON = 18.06;

/// A fix every 10 s from `a` to `b`, at the speed and latitude given.
function fixes(
  ident: string,
  a: number,
  b: number,
  speedAt: (s: number) => number,
  latAt: (s: number) => number = (s) => 59.33 + s / 100_000,
) {
  const out: IngestPosition[] = [];
  for (let s = a; s <= b; s += 10)
    out.push({
      ident,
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
const unit = async (id: string) => await db.insert(vehicle).values({ id, ident: id, name: id });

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
const acted = async (alertId: string) => {
  const ids = (await firings(alertId)).map((f) => f.id);
  return ids.length === 0
    ? 0
    : (await db.select().from(alertAction).where(inArray(alertAction.firingId, ids))).length;
};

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
