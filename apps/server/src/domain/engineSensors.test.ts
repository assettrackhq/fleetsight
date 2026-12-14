// The engine reads a unit's Ignition and Mileage sensors, live and in a recompute alike, and an
// Ignition sensor change, own or from a template, recomputes the units it reaches.
import type { IngestPosition } from '@fleetsight-core/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { calcState, interval, sensor, vehicle } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { ingestBatch } = await import('./ingest/ingest.js');
const { changeUnit, listUnits, unitAnswer } = await import('./fleet/index.js');
const sensors = await import('./sensors/index.js');
const { pendingReplays, REPLAY, requestReplay, runReplays } = await import(
  '../adapters/engine/index.js'
);
const { and, eq, inArray } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MIN = 60_000;
const at = (minute: number) => new Date(START + minute * MIN);
const pos = (
  ident: string,
  minute: number,
  speed: number,
  params: Record<string, number | boolean> = {},
): IngestPosition => ({
  ident,
  timestamp: at(minute).toISOString(),
  receivedAt: at(minute).toISOString(),
  'position.latitude': 59.33 + (speed > 0 ? minute / 1000 : 0),
  'position.longitude': 18.06,
  'position.speed': speed,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, 'engine.ignition.status': false, ...params },
});
const span = (
  ident: string,
  a: number,
  b: number,
  speed: number,
  params: (minute: number) => Record<string, number | boolean> = () => ({}),
) => Array.from({ length: b - a + 1 }, (_, i) => pos(ident, a + i, speed, params(a + i)));

async function send(positions: IngestPosition[]) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(newest + 5_000);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}
const unit = async (id: string) => await db.insert(vehicle).values({ id, ident: id, name: id });
const sensorOf = async (id: string, type: 'ignition' | 'mileage' | 'custom') =>
  (
    await db
      .select({ id: sensor.id })
      .from(sensor)
      .where(and(eq(sensor.vehicleId, id), eq(sensor.type, type)))
  )[0]?.id ?? '';
const setFormula = async (id: string, type: 'ignition' | 'mileage' | 'custom', formula: string) =>
  await sensors.changeSensor(id, await sensorOf(id, type), { formula });
const tripRows = async (id: string) =>
  (await db.select().from(interval).where(eq(interval.vehicleId, id)))
    .filter((row) => row.type === 'trip')
    .sort((a, b) => a.begin.getTime() - b.begin.getTime());
const trips = async (id: string) =>
  (await tripRows(id)).map((row) => [row.begin.getTime(), row.end.getTime()]);
async function replayAll(id: string) {
  while ((await pendingReplays([id])).has(id)) await runReplays(at(240));
}
const asked = async (ids: string[]) => [...(await pendingReplays(ids)).keys()].sort();
const forget = async () => await db.delete(calcState).where(eq(calcState.name, REPLAY));

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

/// 20 minutes at 50 km/h with the engine on by `io.ign` only, then parked with it off.
const drive = (id: string, ign: (minute: number) => Record<string, number | boolean>) => [
  ...span(id, 0, 20, 50, ign),
  ...span(id, 21, 40, 0, (m) => ({ ...ign(m), 'io.ign': 0 })),
];

it('opens trips on an Ignition sensor that reads a custom parameter, live and recomputed', async () => {
  await unit('custom');
  await unit('stock');
  await setFormula('custom', 'ignition', 'io.ign');
  await forget();
  /// The stock unit keeps `engine.ignition.status`, which these messages hold off.
  for (const id of ['custom', 'stock']) await send(drive(id, () => ({ 'io.ign': 1 })));
  const live = await trips('custom');
  expect(live).toHaveLength(1);
  expect(await trips('stock')).toEqual([]);

  await requestReplay('custom', new Date(0));
  await replayAll('custom');
  expect(await trips('custom')).toEqual(live);
});

it('recomputes a custom-ignition unit after a moving speed change as live ingestion would', async () => {
  await unit('fast-live');
  await unit('fast-changed');
  for (const id of ['fast-live', 'fast-changed']) await setFormula(id, 'ignition', 'io.ign');
  await changeUnit('fast-live', { trip: { movingKmh: 40 } });
  await forget();
  /// 50 km/h, then 30: a trip at a floor of 3, a shorter one at 40.
  const route = (id: string) => [
    ...span(id, 0, 20, 50, () => ({ 'io.ign': 1 })),
    ...span(id, 21, 40, 30, () => ({ 'io.ign': 1 })),
    ...span(id, 41, 60, 0, () => ({ 'io.ign': 0 })),
  ];
  for (const id of ['fast-live', 'fast-changed']) await send(route(id));
  await changeUnit('fast-changed', { trip: { movingKmh: 40 } });
  await replayAll('fast-changed');
  expect(await trips('fast-live')).toHaveLength(1);
  expect(await trips('fast-changed')).toEqual(await trips('fast-live'));
});

it('keeps prev() across the chunks of a recompute', async () => {
  const chunk = limits.units.replayChunk;
  await unit('latch');
  /// The camera says io.ign only when it changes; the sensor holds the last word.
  await setFormula('latch', 'ignition', 'io.ign ?? prev($[Ignition])');
  await forget();
  const said = (m: number): Record<string, number> => (m === 0 ? { 'io.ign': 1 } : {});
  await send(drive('latch', said));
  for (let m = 41; m <= 44; m += 1) await send([pos('latch', m, 0)]);
  const live = await trips('latch');
  expect(live).toHaveLength(1);
  try {
    (limits.units as { replayChunk: number }).replayChunk = 4;
    await requestReplay('latch', new Date(0));
    await replayAll('latch');
  } finally {
    (limits.units as { replayChunk: number }).replayChunk = chunk;
  }
  expect(await trips('latch')).toEqual(live);
});

it('measures a trip by the Mileage counter, and by GPS without one', async () => {
  await unit('counted');
  await unit('gps');
  await db.delete(sensor).where(and(eq(sensor.vehicleId, 'gps'), eq(sensor.type, 'mileage')));
  for (const id of ['counted', 'gps']) {
    await setFormula(id, 'ignition', 'io.ign');
    await forget();
    await send(drive(id, (m) => ({ 'io.ign': 1, 'vehicle.mileage': 1000 + Math.min(m, 20) })));
  }
  const distance = async (id: string) =>
    ((await tripRows(id))[0]?.metrics as { distance?: number } | undefined)?.distance;
  expect(await distance('counted')).toBeCloseTo(20, 6);
  /// 20 minutes at a thousandth of a degree north each: about 2.2 km.
  expect(await distance('gps')).toBeGreaterThan(2);
  expect(await distance('gps')).toBeLessThan(3);
});

it('shows the Mileage sensor’s latest reading as the odometer, else the stored one', async () => {
  await unit('odo-sensor');
  await unit('odo-none');
  await setFormula('odo-sensor', 'mileage', 'can.mileage');
  await db.delete(sensor).where(and(eq(sensor.vehicleId, 'odo-none'), eq(sensor.type, 'mileage')));
  for (const id of ['odo-sensor', 'odo-none'])
    await send([pos(id, 0, 0, { 'vehicle.mileage': 100, 'can.mileage': 5000 })]);
  const shown = async (id: string) => {
    const [one] = await listUnits([id]);
    return one && unitAnswer(one).odometerKm;
  };
  expect(await shown('odo-sensor')).toBe(5000);
  expect(await shown('odo-none')).toBe(100);
  /// A message that does not carry the counter keeps the last reading.
  await send([pos('odo-sensor', 1, 0)]);
  expect(await shown('odo-sensor')).toBe(5000);
  /// Without its Mileage sensor the unit shows the odometer it stored.
  await sensors.deleteSensor('odo-sensor', await sensorOf('odo-sensor', 'mileage'));
  expect(await shown('odo-sensor')).toBe(100);
});

it('recomputes a unit whose Ignition sensor changes, and not for a Signal edit', async () => {
  await unit('edits');
  await forget();
  await setFormula('edits', 'custom', 'gsm.signal.level * 2');
  await sensors.changeSensor('edits', await sensorOf('edits', 'ignition'), { name: 'Key' });
  expect(await asked(['edits'])).toEqual([]);

  await setFormula('edits', 'ignition', 'io.ign');
  expect(await asked(['edits'])).toEqual(['edits']);
  await forget();
  await sensors.changeSensor('edits', await sensorOf('edits', 'ignition'), { unavailable: 1 });
  expect(await asked(['edits'])).toEqual(['edits']);
  await forget();

  await sensors.deleteSensor('edits', await sensorOf('edits', 'ignition'));
  expect(await asked(['edits'])).toEqual(['edits']);
  await forget();
  await sensors.createSensor('edits', { name: 'Ignition', type: 'ignition', formula: 'io.ign' });
  expect(await asked(['edits'])).toEqual(['edits']);
  await forget();
  await sensors.createSensor('edits', { name: 'Door', type: 'customDigital', formula: 'din.0' });
  expect(await asked(['edits'])).toEqual([]);
});

it('recomputes every unit on a template whose Ignition entry changes', async () => {
  for (const id of ['tpl-a', 'tpl-b', 'tpl-off']) await unit(id);
  const made = await sensors.createTemplate({ name: 'Keyed' });
  if (!made || 'error' in made) throw new Error('no template');
  const entry = await sensors.createEntry(made.id, {
    name: 'Ignition',
    type: 'ignition',
    formulas: ['io.ign'],
  });
  if (!entry || 'error' in entry) throw new Error('no entry');
  await forget();

  /// Applying it changes the unit's Ignition sensor: its own reads another parameter.
  for (const id of ['tpl-a', 'tpl-b']) await sensors.followTemplate(id, { templateId: made.id });
  expect(await asked(['tpl-a', 'tpl-b', 'tpl-off'])).toEqual(['tpl-a', 'tpl-b']);
  await forget();

  await sensors.changeEntry(made.id, entry.id, { formulas: ['io.key'] });
  expect(await asked(['tpl-a', 'tpl-b', 'tpl-off'])).toEqual(['tpl-a', 'tpl-b']);
  await forget();
  await sensors.changeEntry(made.id, entry.id, { icon: 'power' });
  expect(await asked(['tpl-a', 'tpl-b'])).toEqual([]);

  /// Detaching keeps the same sensor as the unit's own: nothing to recompute.
  await sensors.detachSensor('tpl-a', `t.${entry.id}.1`);
  expect(await asked(['tpl-a'])).toEqual([]);
  /// Leaving keeps it too; deleting the entry takes it from the unit still on the template.
  await sensors.followTemplate('tpl-a', { templateId: null });
  expect(await asked(['tpl-a'])).toEqual([]);
  await sensors.deleteEntry(made.id, entry.id);
  expect(await asked(['tpl-a', 'tpl-b'])).toEqual(['tpl-b']);
  await db.delete(vehicle).where(inArray(vehicle.id, ['tpl-a', 'tpl-b', 'tpl-off']));
});
