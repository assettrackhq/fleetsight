// Zones end to end: a save refused as drawn rather than repaired, a unit that drives into a zone
// getting a visit from the engine, a zone change recomputing the units it covers, and the trip
// address saying the zone's name, and the stops report naming the zone a unit parked in.
import type { IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { FORMATS, render } = await import('../reports/render.js');
const { db } = await import('../db/client.js');
const { calcState, interval, unitGroup, unitGroupMember, vehicle, zone } = await import(
  '../db/schema.js'
);
const { ingestBatch } = await import('./ingest/ingest.js');
const { tripsBetween } = await import('./ingest/trips.js');
const {
  createZone,
  deleteZone,
  getZone,
  listZones,
  openVisits,
  replaceZone,
  selfIntersects,
  zoneNamesAt,
  zoneVisits,
} = await import('./zones/index.js');
const { geofenceOf, pendingReplays, runReplays, zonesFor } = await import(
  '../adapters/engine/index.js'
);
const { isPointInGeofence } = await import('fleet-telematics-engine');
const { limits } = await import('../config/limits.js');
const { runSweeps } = await import('../jobs/intervals.js');
const { deleteUnitGroup, importUnits, listUnits, updateUnitGroup } = await import(
  './fleet/index.js'
);
const { and, eq } = await import('drizzle-orm');
const { parseSpec, runSpec } = await import('./dashboards/report.js');

const report = async (spec: unknown) => {
  const parsed = parseSpec(spec);
  if ('error' in parsed) throw new Error(parsed.error);
  return (await runSpec(parsed.spec, 'UTC')).rows;
};
const MAY = { from: '2026-05-04', to: '2026-05-04' };

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MIN = 60_000;
const at = (minute: number) => new Date(START + minute * MIN);
/// A tenth of a kilometre north a minute; parked, it stands where minute 10 put it.
const pos = (ident: string, minute: number, parked = false): IngestPosition => ({
  ident,
  timestamp: at(minute).toISOString(),
  receivedAt: at(minute).toISOString(),
  'position.latitude': 59.33 + (parked ? 10 : minute) / 1000,
  'position.longitude': 18.06,
  'position.speed': parked ? 0 : 50,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, 'engine.ignition.status': !parked },
});
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
async function send(positions: IngestPosition[]) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(newest + 5_000);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}
const visitsOf = async (unitId: string, zoneId: string) =>
  await db
    .select()
    .from(interval)
    .where(
      and(
        eq(interval.vehicleId, unitId),
        eq(interval.type, 'geofence-visit'),
        eq(interval.partitionKey, zoneId),
      ),
    );

const DEPOT = { lat: 59.34, lon: 18.06 };
const circle = { kind: 'circle', ...DEPOT, radiusM: 200 } as const;
/// A square of about 330 m round the depot.
const square = [
  { lat: 59.3385, lon: 18.057 },
  { lat: 59.3385, lon: 18.063 },
  { lat: 59.3415, lon: 18.063 },
  { lat: 59.3415, lon: 18.057 },
];
const polygon = (...rings: (typeof square)[][]) => ({
  kind: 'polygon' as const,
  parts: rings.map(([points = [], ...holes]) => ({ points, holes })),
});
const made = <T>(saved: T | { error: string } | undefined): T => {
  if (!saved || (typeof saved === 'object' && 'error' in saved))
    throw new Error(JSON.stringify(saved));
  return saved as T;
};

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('refuses a polygon past the point limit, crossing itself or on one line, and saves none', async () => {
  const many = range(0, limits.zones.points).map((i) => ({
    lat: 59 + Math.sin((i / (limits.zones.points + 1)) * 2 * Math.PI),
    lon: 18 + Math.cos((i / (limits.zones.points + 1)) * 2 * Math.PI),
  }));
  const base = { name: 'X', colour: '#336699' };
  const tooMany = await createZone({ ...base, shape: polygon([many]) }, null);
  expect(tooMany).toEqual({
    error: `a polygon may have at most ${limits.zones.points} points, outlines and holes together; this one has ${many.length}`,
  });
  const bowtie = [square[0], square[2], square[1], square[3]];
  expect(
    await createZone({ ...base, shape: polygon([bowtie as typeof square]) }, null),
  ).toMatchObject({ error: expect.stringContaining('cross') });
  const line = [
    { lat: 1, lon: 1 },
    { lat: 2, lon: 2 },
    { lat: 3, lon: 3 },
  ];
  expect(await createZone({ ...base, shape: polygon([line]) }, null)).toMatchObject({
    error: expect.stringContaining('area'),
  });
  expect(await createZone({ ...base, shape: { ...circle, radiusM: 0 } }, null)).toMatchObject({
    error: expect.stringContaining('radiusM'),
  });
  expect(await createZone({ ...base, shape: circle, unitGroups: ['nope'] }, null)).toEqual({
    error: 'no unit group with id nope',
  });
  expect(selfIntersects(square)).toBe(false);
  expect(await listZones()).toEqual([]);
});

let depot = '';

it('gives a unit that drives into a zone a visit, open while it is inside and closed once it leaves', async () => {
  depot = made(await createZone({ name: 'Depot', colour: '#336699', shape: circle }, 'u1')).id;
  await db.insert(vehicle).values({ id: 'z1', ident: 'z1', name: 'Van' });
  await send([
    ...range(0, 10).map((m) => pos('z1', m)),
    ...range(11, 25).map((m) => pos('z1', m, true)),
  ]);

  const open = await zoneVisits(depot, { offset: 0, limit: 10 });
  expect(open.total).toBe(1);
  expect(open.visits[0]).toMatchObject({ unitId: 'z1', zoneName: 'Depot', leftAt: null });
  expect((await listZones())[0]?.unitsInside).toBe(1);

  await send(range(26, 32).map((m) => pos('z1', m)));
  const [visit] = await visitsOf('z1', depot);
  expect(visit?.begin.getTime()).toBeGreaterThanOrEqual(at(8).getTime());
  expect(visit?.begin.getTime()).toBeLessThanOrEqual(at(10).getTime());
  expect(visit?.end.getTime()).toBeGreaterThanOrEqual(at(24).getTime());
  expect(visit?.end.getTime()).toBeLessThanOrEqual(at(27).getTime());
  const closed = await zoneVisits(depot, { offset: 0, limit: 10 });
  expect(closed.visits).toHaveLength(1);
  expect(closed.visits[0]?.leftAt).toBe(visit?.end.toISOString());
  expect(closed.visits[0]?.dwellS).toBe(
    Math.round((visit!.end.getTime() - visit!.begin.getTime()) / 1000),
  );
  expect((await zoneVisits(depot, { from: at(40), offset: 0, limit: 10 })).total).toBe(0);
  const name = closed.visits[0]?.unitName ?? '';
  expect((await zoneVisits(depot, { q: name.toUpperCase(), offset: 0, limit: 10 })).total).toBe(1);
  expect((await zoneVisits(depot, { q: `${name}?`, offset: 0, limit: 10 })).total).toBe(0);
  const past = await zoneVisits(depot, { offset: 5, limit: 10 });
  expect(past.total).toBe(1);
  expect(past.visits).toEqual([]);
  expect((await listZones())[0]?.unitsInside).toBe(0);
});

it('says the zone before the street address where a trip ends inside one', async () => {
  const [trip] =
    (await tripsBetween('z1', at(0).getTime(), at(60).getTime(), { withDrivers: false })) ?? [];
  expect(trip?.endAddress).toBe('Depot, near Stockholm, 1 km NW');
  expect(trip?.startAddress).toMatch(/^near /);
});

let yard = '';

it('recomputes every unit a new zone covers over its stored fixes', async () => {
  yard = made(
    await createZone({ name: 'Yard', colour: '#aa3300', shape: polygon([square]) }, null),
  ).id;
  expect((await pendingReplays(['z1'])).has('z1')).toBe(true);
  expect(await visitsOf('z1', yard)).toEqual([]);

  vi.setSystemTime(at(40));
  while ((await pendingReplays(['z1'])).size > 0) await runReplays(at(40));
  expect(await visitsOf('z1', yard)).toHaveLength(1);
  expect(await visitsOf('z1', depot)).toHaveLength(1);
});

it('reports the visits, and the zone a trip ended in, first by name', async () => {
  const visits = await report({
    source: 'zoneVisits',
    window: MAY,
    columns: ['unit', 'zone', 'entered', 'left', 'dwellMin'],
    sort: [{ by: 'zone', dir: 'asc' }],
  });
  expect(visits.map((row) => [row.unit, row.zone])).toEqual([
    ['Van', 'Depot'],
    ['Van', 'Yard'],
  ]);
  const [stay] = await visitsOf('z1', depot);
  expect(visits[0]?.dwellMin).toBe((stay!.end.getTime() - stay!.begin.getTime()) / 60_000);

  const trips = await report({
    source: 'trips',
    window: MAY,
    filter: [{ field: 'kind', op: '=', value: 'trip' }],
    columns: ['began', 'startZone', 'endZone'],
    sort: [{ by: 'began', dir: 'asc' }],
  });
  expect(trips[0]?.endZone).toBe('Depot');
  expect(trips[0]?.startZone ?? null).toBeNull();
});

it('reports a parking by the zone it stood in, first by name', async () => {
  const stops = await report({
    source: 'stops',
    window: MAY,
    filter: [{ field: 'kind', op: '=', value: 'parking' }],
    columns: ['unit', 'began', 'ended', 'durationMin', 'zone', 'address'],
  });
  const [parked] = await db
    .select()
    .from(interval)
    .where(and(eq(interval.vehicleId, 'z1'), eq(interval.type, 'parking')));
  expect(stops).toHaveLength(1);
  expect(stops[0]).toMatchObject({
    unit: 'Van',
    zone: 'Depot',
    durationMin: (parked!.end.getTime() - parked!.begin.getTime()) / 60_000,
  });
  expect(stops[0]?.address).toBe('near Stockholm, 1 km NW');
});

it('credits the towns in the heading of their column, in every format, and no other column', async () => {
  const parsed = parseSpec({ source: 'stops', window: MAY, columns: ['unit', 'address'] });
  if ('error' in parsed) throw new Error(parsed.error);
  const answer = await runSpec(parsed.spec, 'UTC');
  expect(answer.columns.map((one) => one.label)).toEqual([
    'Unit',
    expect.stringMatching(/ \(GeoNames\.org, CC BY 4\.0\)$/),
  ]);
  for (const format of FORMATS) expect(render(answer, format)).toContain('GeoNames.org, CC BY 4.0');
});

it('covers only the units of the groups a zone names, and recomputes the old and the new', async () => {
  await db.insert(unitGroup).values({ id: 'g1', name: 'Vans' });
  const replaced = made(
    await replaceZone(yard, {
      name: 'Yard',
      colour: '#aa3300',
      shape: polygon([square]),
      unitGroups: ['g1'],
    }),
  );
  expect(replaced.unitGroups).toEqual(['g1']);
  expect(replaced.shape).toEqual(polygon([square]));
  /// The old zone covered every unit, so the replace asks for z1 although it is in no group.
  expect((await pendingReplays(['z1'])).has('z1')).toBe(true);
  expect((await zonesFor(['z1'])).get('z1')?.map((one) => one.id)).toEqual([depot]);

  await db.insert(unitGroupMember).values({ groupId: 'g1', unitId: 'z1' });
  expect((await zonesFor(['z1'])).get('z1')?.map((one) => one.id)).toEqual([depot, yard]);
});

it('takes the visits along when a zone goes', async () => {
  vi.setSystemTime(at(41));
  while ((await pendingReplays(['z1'])).size > 0) await runReplays(at(41));
  expect(await visitsOf('z1', yard)).toHaveLength(1);
  await db.delete(calcState).where(eq(calcState.name, 'replay'));

  expect((await deleteZone(yard))?.name).toBe('Yard');
  expect(await visitsOf('z1', yard)).toEqual([]);
  expect((await pendingReplays(['z1'])).has('z1')).toBe(true);
  expect((await listZones()).map((one) => one.name)).toEqual(['Depot']);
  await runSweeps(at(42));
});

/// A square of side `size` degrees with its south-west corner at lat, lon.
const box = (lat: number, lon: number, size: number) => [
  { lat, lon },
  { lat, lon: lon + size },
  { lat: lat + size, lon: lon + size },
  { lat: lat + size, lon },
];
const FAR = { lat: 59.4, lon: 18.2 };

it('counts no unit standing in a hole, and a unit in either part of a zone once', async () => {
  const band = made(
    await createZone(
      { name: 'Band', colour: '#aa3300', shape: polygon([box(59.336, 18.054, 0.012), square]) },
      null,
    ),
  ).id;
  const pair = made(
    await createZone(
      {
        name: 'Pair',
        colour: '#aa3300',
        shape: polygon([square], [box(FAR.lat - 0.001, FAR.lon - 0.001, 0.002)]),
      },
      null,
    ),
  ).id;
  await db.insert(vehicle).values([
    { id: 'h1', ident: 'h1', name: 'In the hole' },
    { id: 'h2', ident: 'h2', name: 'Far' },
  ]);
  const far = (minute: number): IngestPosition => ({
    ...pos('h2', minute, true),
    'position.latitude': FAR.lat,
    'position.longitude': FAR.lon,
  });
  await send(range(50, 70).flatMap((m) => [pos('h1', m, true), far(m)]));

  const inside = new Map((await listZones()).map((one) => [one.name, one.unitsInside]));
  expect(inside.get('Band')).toBe(0);
  expect(inside.get('Pair')).toBe(2);
  const visitors = async (id: string) =>
    (await zoneVisits(id, { offset: 0, limit: 10 })).visits
      .map((visit) => visit.unitId)
      .filter((unit) => unit.startsWith('h'))
      .sort();
  expect(await visitors(band)).toEqual([]);
  expect(await visitors(pair)).toEqual(['h1', 'h2']);
  /// First by name: Band would answer for the depot if its hole were not one.
  expect(await zoneNamesAt('h1', [DEPOT, FAR, { lat: 59.337, lon: 18.06 }])).toEqual([
    'Depot',
    'Pair',
    'Band',
  ]);
});

it('reads a polygon saved as one ring before zones had parts', async () => {
  const id = 'old-ring';
  await db.insert(zone).values({
    id,
    name: 'Old',
    kind: 'polygon',
    geometry: {
      type: 'Polygon',
      coordinates: [[...square, square[0]!].map((p): [number, number] => [p.lon, p.lat])],
    },
    centerLat: DEPOT.lat,
    centerLon: DEPOT.lon,
    colour: '#336699',
  });
  const old = await getZone(id);
  expect(old?.shape).toEqual(polygon([square]));
  const [row] = await db.select().from(zone).where(eq(zone.id, id));
  expect(isPointInGeofence(DEPOT.lat, DEPOT.lon, geofenceOf(row!))).toBe(true);
});

it('recomputes a unit that joins or leaves a group a zone names, and strikes a group that goes', async () => {
  const replays = () => db.delete(calcState).where(eq(calcState.name, 'replay'));
  await db.insert(unitGroup).values({ id: 'g-lot', name: 'Lot' });
  const lot = made(
    await createZone(
      { name: 'Lot', colour: '#aa3300', shape: polygon([square]), unitGroups: ['g-lot'] },
      null,
    ),
  ).id;
  await replays();
  made(await updateUnitGroup('g-lot', { unitIds: ['z1'] }));
  expect((await pendingReplays(['z1'])).has('z1')).toBe(true);

  await replays();
  /// Struck, the group would leave Lot naming none, which covers every unit.
  expect(await deleteUnitGroup('g-lot')).toEqual({
    error:
      'the zones Lot apply to this group alone; give them another unit group, or none to cover every unit, first',
  });
  expect((await getZone(lot))?.unitGroups).toEqual(['g-lot']);
  expect((await pendingReplays(['z1'])).has('z1')).toBe(false);

  await db.insert(unitGroup).values({ id: 'g-gate', name: 'Gate' });
  made(
    await replaceZone(lot, {
      name: 'Lot',
      colour: '#aa3300',
      shape: polygon([square]),
      unitGroups: ['g-lot', 'g-gate'],
    }),
  );
  await replays();
  expect(made(await deleteUnitGroup('g-lot')).name).toBe('Lot');
  expect((await getZone(lot))?.unitGroups).toEqual(['g-gate']);
  expect((await pendingReplays(['z1'])).has('z1')).toBe(true);
  await deleteZone(lot);
  await db.delete(unitGroup).where(eq(unitGroup.id, 'g-gate'));
});

it('recomputes no unit for a new name or colour, and only the units a new scope moves', async () => {
  const replays = () => db.delete(calcState).where(eq(calcState.name, 'replay'));
  await db.insert(vehicle).values({ id: 'r2', ident: 'r2', name: 'Other' });
  await db.insert(unitGroup).values({ id: 'g-dock', name: 'Dock' });
  await db.insert(unitGroupMember).values({ groupId: 'g-dock', unitId: 'z1' });
  const body = { name: 'Dock', colour: '#aa3300', shape: polygon([square]) };
  const dock = made(await createZone(body, null)).id;
  await replays();

  made(await replaceZone(dock, { ...body, name: 'Dock yard', colour: '#112233' }));
  expect((await pendingReplays(['z1', 'r2'])).size).toBe(0);

  made(await replaceZone(dock, { ...body, unitGroups: ['g-dock'] }));
  expect([...(await pendingReplays(['z1', 'r2'])).keys()]).toEqual(['r2']);
  await replays();

  made(await replaceZone(dock, { ...body, unitGroups: ['g-dock'], shape: circle }));
  expect([...(await pendingReplays(['z1', 'r2'])).keys()]).toEqual(['z1']);
  await replays();
  await deleteZone(dock);
  await replays();
  await db.delete(unitGroup).where(eq(unitGroup.id, 'g-dock'));
  await db.delete(vehicle).where(eq(vehicle.id, 'r2'));
});

it('recomputes a unit an import puts in a group a zone names', async () => {
  const replays = () => db.delete(calcState).where(eq(calcState.name, 'replay'));
  await db.insert(unitGroup).values({ id: 'g-bay', name: 'Bay' });
  const bay = made(
    await createZone(
      { name: 'Bay', colour: '#aa3300', shape: polygon([square]), unitGroups: ['g-bay'] },
      null,
    ),
  ).id;
  await replays();
  await importUnits([{ ident: 'z1', group: 'Bay' }], false);
  expect((await pendingReplays(['z1'])).has('z1')).toBe(true);
  await replays();
  await deleteZone(bay);
  await replays();
  await db.delete(unitGroup).where(eq(unitGroup.id, 'g-bay'));
});

it('refuses a zone past the most an organisation keeps', async () => {
  const most = limits.zones.count;
  (limits.zones as { count: number }).count = (await listZones()).length;
  try {
    expect(await createZone({ name: 'One more', colour: '#336699', shape: circle }, null)).toEqual({
      error: `an organisation may keep at most ${limits.zones.count} zones`,
    });
  } finally {
    (limits.zones as { count: number }).count = most;
  }
});

it('refuses a name another zone holds, whatever its case and spaces, and keeps a zone its own', async () => {
  const body = (name: string) => ({ name, colour: '#336699', shape: circle });
  const twin = made(await createZone(body('Twin Gate'), null)).id;
  expect(await createZone(body('  twin gate '), null)).toEqual({
    error: 'there is already a zone called twin gate',
  });
  const other = made(await createZone(body('Other Gate'), null)).id;
  expect(await replaceZone(other, body('TWIN GATE'))).toEqual({
    error: 'there is already a zone called TWIN GATE',
  });
  expect(made(await replaceZone(twin, body('twin gate'))).name).toBe('twin gate');
  await deleteZone(twin);
  await deleteZone(other);
});

it('checks an open visit against the moment it is asked at, not the database clock', async () => {
  const gate = made(
    await createZone({ name: 'Expiring Gate', colour: '#336699', shape: circle }, null),
  );
  await db.insert(vehicle).values({ id: 'exp1', ident: 'exp1', name: 'Expiring' });
  const expiresAt = at(30);
  await db.insert(calcState).values({
    deviceKey: 'exp1',
    name: 'interval:geofence-visit',
    state: { [gate.id]: { openedAt: at(10).toISOString() } },
    expiresAt,
  });
  const early = at(20);
  const late = at(40);
  expect((await openVisits(early)).map((one) => one.unitId)).toContain('exp1');
  expect((await openVisits(late)).map((one) => one.unitId)).not.toContain('exp1');
  expect((await zoneVisits(gate.id, { offset: 0, limit: 10 }, early)).total).toBe(1);
  expect((await zoneVisits(gate.id, { offset: 0, limit: 10 }, late)).total).toBe(0);
  expect((await listUnits('UTC', ['exp1'], early.getTime()))[0]?.zones).toEqual([
    { id: gate.id, name: 'Expiring Gate', colour: '#336699' },
  ]);
  expect((await listUnits('UTC', ['exp1'], late.getTime()))[0]?.zones).toEqual([]);
});
