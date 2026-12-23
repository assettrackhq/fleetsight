// The engine reads a unit's Ignition and Mileage sensors, live and in a recompute alike, and an
// Ignition sensor change, own or from a template, recomputes the units it reaches.
import type { IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./ingest/lookBack.js', async (original) => {
  const real = await original<typeof import('./ingest/lookBack.js')>();
  return { ...real, readRows: vi.fn(real.readRows) };
});
vi.mock('./sensors/index.js', async (original) => {
  const real = await original<typeof import('./sensors/index.js')>();
  return { ...real, evaluateFrom: vi.fn(real.evaluateFrom) };
});

const { db } = await import('../db/client.js');
const { calcState, interval, sensor, telemetry, vehicle } = await import('../db/schema.js');
const { readRows } = await import('./ingest/lookBack.js');
const { limits } = await import('../config/limits.js');
const { ingestBatch, latestReadings } = await import('./ingest/index.js');
const { changeUnit, listUnits, removeUnit, unitAnswer } = await import('./fleet/index.js');
const sensors = await import('./sensors/index.js');
const { pendingReplays, REPLAY, requestReplay, runReplays, spanKey, spans } = await import(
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
  params: { 'position.valid': true, 'jt808.status': 0, ...params },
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
const unit = async (id: string) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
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
  /// The stock unit keeps its default, status bit 0, which these messages hold off.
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
    await send(
      drive(id, (m) => ({ 'io.ign': 1, 'jt808.0x01': (1000 + 0.12 * Math.min(m, 20)) * 10 })),
    );
  }
  const distance = async (id: string) =>
    ((await tripRows(id))[0]?.metrics as { distance?: number } | undefined)?.distance;
  expect(await distance('counted')).toBeCloseTo(2.4, 6);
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
    await send([pos(id, 0, 0, { 'jt808.0x01': 1000, 'can.mileage': 5000 })]);
  const shown = async (id: string) => {
    const [one] = await listUnits('UTC', [id]);
    return one && unitAnswer(one).odometerKm;
  };
  expect(await shown('odo-sensor')).toBe(5000);
  /// A parameter means nothing to the unit without a sensor that reads it.
  expect(await shown('odo-none')).toBe(0);
  /// A message that does not carry the counter keeps the last reading.
  await send([pos('odo-sensor', 1, 0)]);
  expect(await shown('odo-sensor')).toBe(5000);
  /// Without its Mileage sensor the unit shows the odometer it stored, as the fleet report does.
  await sensors.deleteSensor('odo-sensor', await sensorOf('odo-sensor', 'mileage'));
  expect(await shown('odo-sensor')).toBe(5000);
});

it('keeps rssi from a template Signal sensor and reads it under its template key', async () => {
  await unit('sig-template');
  const followed = await sensors.followTemplate('sig-template', { templateId: 'eh26' });
  expect(followed).not.toHaveProperty('error');
  await send([pos('sig-template', 0, 0, { 'jt808.0x30': 21 })]);
  const rows = await db.select().from(telemetry).where(eq(telemetry.ident, 'sig-template'));
  expect(rows.map((r) => r.rssi)).toEqual([21]);
  const readings = (await latestReadings('sig-template')) ?? [];
  expect(readings.find((r) => r.key === 't.signal.1')).toMatchObject({ raw: 21 });
});

it('keeps rssi for a unit whose template has only a Signal sensor', async () => {
  await unit('sig-only');
  const made = await sensors.createTemplate({ name: 'Signal only' });
  if (!made || 'error' in made) throw new Error('no template');
  const entry = await sensors.createEntry(made.id, {
    name: 'Signal',
    type: 'custom',
    formulas: ['jt808.0x30'],
  });
  if (!entry || 'error' in entry) throw new Error('no entry');
  await sensors.followTemplate('sig-only', { templateId: made.id });
  await db.delete(sensor).where(and(eq(sensor.vehicleId, 'sig-only'), eq(sensor.type, 'ignition')));
  await db.delete(sensor).where(and(eq(sensor.vehicleId, 'sig-only'), eq(sensor.type, 'mileage')));
  await send([pos('sig-only', 0, 0, { 'jt808.0x30': 19 })]);
  const rows = await db.select().from(telemetry).where(eq(telemetry.ident, 'sig-only'));
  expect(rows.map((r) => r.rssi)).toEqual([19]);
});

it('recomputes a unit whose Ignition sensor changes, and not for a Signal edit', async () => {
  await unit('edits');
  await forget();
  await setFormula('edits', 'custom', 'jt808.0x30 * 2');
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

it('keeps a Mileage reading that came without a fix', async () => {
  await unit('odo-nofix');
  await send([pos('odo-nofix', 0, 0, { 'jt808.0x01': 1000 })]);
  await send([pos('odo-nofix', 1, 0, { 'jt808.0x01': 3000, 'position.valid': false })]);
  const [one] = await listUnits('UTC', ['odo-nofix']);
  expect(one && unitAnswer(one).odometerKm).toBe(300);
});

it('never shows a counter that read 0 as the odometer', async () => {
  await unit('odo-zero');
  await send([pos('odo-zero', 0, 0, { 'jt808.0x01': 0 })]);
  const [one] = await listUnits('UTC', ['odo-zero']);
  expect(one?.mileageKm).toBeNull();
  expect(one && unitAnswer(one).odometerKm).toBe(0);
});

it('asks no recompute for a Mileage sensor change and drops the reading shown', async () => {
  await unit('odo-edit');
  await send([pos('odo-edit', 0, 0, { 'jt808.0x01': 1000 })]);
  await forget();
  await setFormula('odo-edit', 'mileage', 'jt808.0x01 / 5');
  expect(await asked(['odo-edit'])).toEqual([]);
  expect((await listUnits('UTC', ['odo-edit']))[0]?.mileageKm).toBeNull();
});

it('counts today’s km of the open trip by the counter, as the closed trip will', async () => {
  await unit('open-km');
  await setFormula('open-km', 'ignition', 'io.ign');
  await forget();
  await send(
    span('open-km', 0, 20, 50, (m) => ({ 'io.ign': 1, 'jt808.0x01': (1000 + 0.12 * m) * 10 })),
  );
  const [one] = await listUnits('UTC', ['open-km']);
  expect(one?.distanceTodayKm).toBeCloseTo(2.4, 6);
});

it('forgets a recompute’s memory when it ends, and a removed unit’s', async () => {
  await unit('forgotten');
  await setFormula('forgotten', 'ignition', 'io.ign ?? prev($[Ignition])');
  await forget();
  await send(drive('forgotten', (m): Record<string, number> => (m === 0 ? { 'io.ign': 1 } : {})));
  await requestReplay('forgotten', new Date(0));
  await replayAll('forgotten');
  const keys = () => [...spans.keys()].filter((k) => k.startsWith('forgotten'));
  expect(keys()).toEqual([spanKey('forgotten', 'live')]);
  await removeUnit('forgotten');
  expect(keys()).toEqual([]);
});

it('reads a span far behind its memory in pages', async () => {
  const most = limits.sensors.lookBackPageMost;
  await unit('far');
  await setFormula('far', 'ignition', 'io.ign ?? prev($[Ignition])');
  await forget();
  await send([pos('far', 0, 50, { 'io.ign': 1 })]);
  /// Stored without the feed, as another process would have: the memory knows none of them.
  await db.insert(telemetry).values(
    Array.from({ length: 10 }, (_, i) => ({
      ident: 'far',
      at: at(1 + i),
      lat: 59.33 + (1 + i) / 1000,
      lon: 18.06,
      speedKmh: 50,
    })),
  );
  vi.mocked(readRows).mockClear();
  try {
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = 4;
    await send(span('far', 11, 20, 50));
  } finally {
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = most;
  }
  const forward = vi.mocked(readRows).mock.calls.filter(([, , ahead]) => ahead);
  expect(forward.length).toBeGreaterThan(0);
  expect(forward.every(([, size]) => size === 4)).toBe(true);
  for (let m = 21; m <= 26; m += 1) await send([pos('far', m, 0, { 'io.ign': 0 })]);
  expect(await trips('far')).toHaveLength(1);
});

it('leaves the memory as it was when a run from it throws', async () => {
  await unit('throws');
  await setFormula('throws', 'ignition', 'io.ign ?? prev($[Ignition])');
  await forget();
  await send(drive('throws', (m): Record<string, number> => (m === 0 ? { 'io.ign': 1 } : {})));
  const key = spanKey('throws', 'live');
  const before = structuredClone(spans.get(key));
  expect(before?.state.lastSensor.size).toBeGreaterThan(0);
  const run = vi.mocked(sensors.evaluateFrom);
  const real = run.getMockImplementation();
  /// Only the run from the memory breaks, after it has read the span; the feed reports it and goes on.
  let broke = 0;
  run.mockImplementation((set, inputs, state) => {
    const out = real?.(set, inputs, state);
    if (state.lastSensor.size === 0) return out as ReturnType<typeof sensors.evaluateFrom>;
    broke += 1;
    throw new Error('the run broke');
  });
  try {
    await send([pos('throws', 41, 50, { 'io.ign': 1 })]);
  } finally {
    if (real) run.mockImplementation(real);
  }
  expect(broke).toBeGreaterThan(0);
  expect(spans.get(key)).toEqual(before);
});

it('keeps what a device sent under an old name in its column, and the sensors’ reading elsewhere', async () => {
  await unit('oldnames');
  await setFormula('oldnames', 'mileage', '((jt808.0x01 / 10) ?? vehicle.mileage) * 1.1');
  await setFormula('oldnames', 'ignition', '!engine.ignition.status');
  await send([
    ...[0, 1, 2].map((m) =>
      pos('oldnames', m, 50, { 'vehicle.mileage': 1000 + m, 'engine.ignition.status': true }),
    ),
    pos('oldnames', 3, 50, { 'jt808.0x01': 10_030 }),
  ]);
  const columns = async () =>
    (await db.select().from(telemetry).where(eq(telemetry.ident, 'oldnames')))
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .map((r) => [r.odometerKm, r.acc]);
  const sent = [
    [1000, true],
    [1001, true],
    [1002, true],
  ];
  expect((await columns()).slice(0, 3)).toEqual(sent);
  for (let run = 0; run < 2; run += 1) {
    await requestReplay('oldnames', new Date(0));
    await replayAll('oldnames');
    const now = await columns();
    expect(now.slice(0, 3)).toEqual(sent);
    expect(now[3]?.[0]).toBeCloseTo(1103.3);
  }
});

it('gives a unit its protocol’s default sensors when the protocol is set, and again when corrected', async () => {
  await db.insert(vehicle).values({ id: 'typed', ident: '123456789012345', name: 'typed' });
  const formulas = async () =>
    (await db.select().from(sensor).where(eq(sensor.vehicleId, 'typed')))
      .map((s) => s.formula)
      .sort();
  await changeUnit('typed', { expectedProtocol: 'teltonika' });
  expect(await formulas()).toContain('teltonika.239 != 0');
  await changeUnit('typed', { expectedProtocol: 'jt808' });
  expect(await formulas()).toContain('bit(jt808.status, 1)');
  expect(await formulas()).not.toContain('teltonika.66 * 0.001');
});
