// A zone trigger fires per zone entered, or once outside all of them, and each firing names the
// zone it was for as it was called then.
import { randomUUID } from 'node:crypto';
import type { AlertBody, IngestPosition } from '@fleetsight/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertFiring, vehicle, zone, zoneGroup, zoneGroupZone } = await import(
  '../../db/schema.js'
);
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const { deleteZone, deleteZoneGroup } = await import('../zones/index.js');
const { asc, eq, sql } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const LON = 18.06;

/// A fix every 10 seconds from `a` to `b`, at the latitude `latAt` gives.
function fixes(ident: string, a: number, b: number, latAt: (second: number) => number) {
  const out: IngestPosition[] = [];
  for (let s = a; s <= b; s += 10)
    out.push({
      ident,
      timestamp: at(s).toISOString(),
      receivedAt: at(s).toISOString(),
      'position.latitude': latAt(s),
      'position.longitude': LON,
      'position.speed': 30,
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
let units = 0;
/// A unit of its own for each test: the database lives across them.
async function unit() {
  units += 1;
  const id = `van${units}`;
  await db.insert(vehicle).values({ id, ident: id, name: id });
  return id;
}

/// A circle of 200 m round `lat`, on the fixes' meridian.
async function place(name: string, lat: number, unitGroups: string[] = []) {
  /// Names are unique: an earlier test's zone of this name steps aside, keeping its place.
  await db
    .update(zone)
    .set({ name: sql`${zone.name} || ' ' || ${zone.id}` })
    .where(sql`lower(${zone.name}) = lower(${name})`);
  const id = randomUUID();
  await db.insert(zone).values({
    id,
    name,
    kind: 'circle',
    centerLat: lat,
    centerLon: LON,
    radiusM: 200,
    colour: '#336699',
    unitGroups,
  });
  return id;
}

const TASK = { kind: 'task', assignee: null, note: '' } as const;
async function made(body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>) {
  const saved = await saveAlert(
    {
      name: 'Zone',
      level: 'high',
      actions: [TASK],
      edges: ['start', 'end'],
      timing: { forAtLeastS: 0, ignoreUnderS: 0 },
      ...body,
    },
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
  (await firings(alertId)).map((f) => [f.edge, (f.trigger as { zone?: string }).zone]);

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('fires one episode per zone entered, naming each, and pairs each end with its own start', async () => {
  const van = await unit();
  const depot = await place('Depot', 59.33);
  const yard = await place('Yard', 59.333);
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [depot, yard], groupIds: [], inside: true },
  });
  await send(fixes(van, 0, 500, (s) => 59.327 + s * 0.00002));

  expect(await seen(id)).toEqual([
    ['start', 'Depot'],
    ['start', 'Yard'],
    ['end', 'Depot'],
    ['end', 'Yard'],
  ]);
  const rows = await firings(id);
  expect(rows.map((f) => (f.trigger as { zoneId?: string }).zoneId)).toEqual([
    depot,
    yard,
    depot,
    yard,
  ]);
  expect(rows.map((f) => f.status)).toEqual(['fired', 'fired', 'fired', 'fired']);
});

it('never fires for a zone the alert does not name, though the unit stands in it', async () => {
  const van = await unit();
  const depot = await place('Depot', 59.33);
  await place('Shop', 59.3305);
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [depot], groupIds: [], inside: true },
  });
  await send(fixes(van, 0, 500, (s) => 59.327 + s * 0.00002));

  expect(await seen(id)).toEqual([
    ['start', 'Depot'],
    ['end', 'Depot'],
  ]);
});

it('fires outside all the zones once, its end naming the zone re-entered', async () => {
  const van = await unit();
  const depot = await place('Depot', 59.33);
  const yard = await place('Yard', 59.34);
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [depot, yard], groupIds: [], inside: false },
  });
  await send(fixes(van, 0, 500, (s) => 59.33 + s * 0.00002));

  expect(await seen(id)).toEqual([
    ['start', ''],
    ['end', 'Yard'],
  ]);
  for (const f of await firings(id)) expect(f.trigger).not.toHaveProperty('zoneId');
});

it('watches a zone scoped to another unit group, so outside does not fire while inside it', async () => {
  const van = await unit();
  const depot = await place('Depot', 59.33, ['other']);
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [depot], groupIds: [], inside: false },
  });
  await send(fixes(van, 0, 300, () => 59.33));

  expect(await seen(id)).toEqual([]);
});

it('reads a zone group as its zones at the batch', async () => {
  const van = await unit();
  const depot = await place('Depot', 59.33);
  const yard = await place('Yard', 59.34);
  await db.insert(zoneGroup).values({ id: 'g', name: 'Sites' });
  await db.insert(zoneGroupZone).values({ groupId: 'g', zoneId: depot });
  const id = await made({ trigger: { kind: 'zone', zoneIds: [], groupIds: ['g'], inside: true } });
  await send(fixes(van, 0, 100, () => 59.33));
  expect(await seen(id)).toEqual([['start', 'Depot']]);

  await db.insert(zoneGroupZone).values({ groupId: 'g', zoneId: yard });
  await send(fixes(van, 110, 600, (s) => 59.33 + (s - 100) * 0.00002));
  expect(await seen(id)).toEqual([
    ['start', 'Depot'],
    ['end', 'Depot'],
    ['start', 'Yard'],
  ]);
});

it("closes an episode in a zone that left the alert's group while the unit was in it", async () => {
  const van = await unit();
  const depot = await place('Depot', 59.33);
  const yard = await place('Yard', 59.34);
  await db.insert(zoneGroup).values({ id: 'leaving', name: 'Leaving' });
  await db.insert(zoneGroupZone).values([
    { groupId: 'leaving', zoneId: depot },
    { groupId: 'leaving', zoneId: yard },
  ]);
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [], groupIds: ['leaving'], inside: true },
  });
  await send(fixes(van, 0, 100, () => 59.33));
  await db.delete(zoneGroupZone).where(eq(zoneGroupZone.zoneId, depot));
  await send(fixes(van, 110, 300, (s) => 59.33 + (s - 100) * 0.00002));

  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, f.status, (f.trigger as { zoneId?: string }).zoneId])).toEqual([
    ['start', 'fired', depot],
    ['end', 'fired', depot],
  ]);
});

it('names the zone at fire time, so a rename later leaves the firing as it was', async () => {
  const van = await unit();
  const depot = await place('Depot', 59.33);
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [depot], groupIds: [], inside: true },
  });
  await send(fixes(van, 0, 100, () => 59.33));
  await db.update(zone).set({ name: 'Depot 2' }).where(eq(zone.id, depot));
  await send(fixes(van, 110, 200, () => 59.33));

  expect(await seen(id)).toEqual([['start', 'Depot']]);
});

it('holds a speed trigger to a zone filter, speeding outside the zone firing nothing', async () => {
  const [inside, outside] = [await unit(), await unit()];
  const depot = await place('Depot', 59.33);
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 20 },
    filters: [{ kind: 'zone', zoneIds: [depot], groupIds: [], inside: true }],
    units: { unitIds: [inside, outside], groupIds: [] },
  });
  await send([...fixes(inside, 0, 100, () => 59.33), ...fixes(outside, 0, 100, () => 59.35)]);

  const rows = await firings(id);
  expect(rows.map((f) => [f.vehicleId, f.edge])).toEqual([[inside, 'start']]);
});

it('takes a deleted zone and zone group out of the alerts naming them, in the same delete', async () => {
  const depot = await place('Depot', 59.33);
  const yard = await place('Yard', 59.34);
  await db.insert(zoneGroup).values({ id: 'gone-g', name: 'Gone' });
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [depot, yard], groupIds: ['gone-g'], inside: true },
  });
  const [made_] = await db.select().from(alert).where(eq(alert.id, id));
  vi.setSystemTime(Date.now() + 60 * S);
  expect((await deleteZone(depot))?.forgotten).toEqual([{ id, enabled: true }]);
  expect((await deleteZoneGroup('gone-g'))?.forgotten).toEqual([{ id, enabled: true }]);
  const [row] = await db.select().from(alert).where(eq(alert.id, id));
  expect(row?.trigger).toEqual({ kind: 'zone', zoneIds: [yard], groupIds: [], inside: true });
  expect(row?.triggerEditedAt.getTime()).toBeGreaterThan(made_?.triggerEditedAt.getTime() ?? 0);
});

it('switches off an alert whose zone filter a delete leaves empty, rather than widen it', async () => {
  const depot = await place('Depot', 59.33);
  const yard = await place('Yard', 59.34);
  const narrowed = await made({
    trigger: { kind: 'speed', test: 'above', above: 20 },
    filters: [{ kind: 'zone', zoneIds: [depot], groupIds: [], inside: true }],
  });
  const kept = await made({
    trigger: { kind: 'speed', test: 'above', above: 20 },
    filters: [{ kind: 'zone', zoneIds: [depot, yard], groupIds: [], inside: true }],
  });
  expect((await deleteZone(depot))?.forgotten).toEqual(
    expect.arrayContaining([
      { id: narrowed, enabled: false },
      { id: kept, enabled: true },
    ]),
  );
  const [row] = await db.select().from(alert).where(eq(alert.id, narrowed));
  expect([row?.enabled, row?.filters]).toEqual([false, []]);
});

it('holds cooldown and the daily cap to each zone, one episode per zone', async () => {
  const van = await unit();
  const depot = await place('Depot', 59.33);
  const yard = await place('Yard', 59.333);
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [depot, yard], groupIds: [], inside: true },
    timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 60, capPerDay: 1 },
  });
  /// Depot then Yard within a minute and a half: inside the cooldown and the cap of either.
  await send(fixes(van, 0, 500, (s) => 59.327 + s * 0.00002));

  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.trigger as { zone?: string }).zone, f.status])).toEqual([
    ['start', 'Depot', 'fired'],
    ['start', 'Yard', 'fired'],
    ['end', 'Depot', 'fired'],
    ['end', 'Yard', 'fired'],
  ]);
});
