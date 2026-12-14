// Camera status takes its card from a unit's Storage sensor and its lenses from its Lens covered
// sensors, the same on the board, a unit's answer, what needs attention and the reports; a unit
// without them keeps what its camera's notices said.
import type { IngestPosition, SensorDef } from '@fleetsight-core/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/// Every row the look back reads, by ident, so a test can hold how far a batch walks.
const looked = new Map<string, number>();
vi.mock('./ingest/lookBack.js', async (original) => {
  const real = await original<typeof import('./ingest/lookBack.js')>();
  const counted =
    <A extends unknown[]>(read: (...a: A) => Promise<Map<string, unknown[]>>) =>
    async (...a: A) => {
      const out = await read(...a);
      for (const [ident, rows] of out) looked.set(ident, (looked.get(ident) ?? 0) + rows.length);
      return out;
    };
  return { ...real, readRows: counted(real.readRows), readPage: counted(real.readPage) };
});

const { db, rawQuery } = await import('../db/client.js');
const { sensor, telemetry, vehicle } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { ingestBatch } = await import('./ingest/ingest.js');
const { listUnits, unitAnswer } = await import('./fleet/index.js');
const { needsAttention } = await import('./events/attention.js');
const { fleetUnits } = await import('../reports/fleet/sql.js');
const { latestReadings } = await import('./ingest/sensors.js');
const sensors = await import('./sensors/index.js');
const { and, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const at = (minute: number) => new Date(START + minute * 60_000);
const pos = (
  ident: string,
  minute: number,
  params: Record<string, number> = {},
): IngestPosition => ({
  ident,
  timestamp: at(minute).toISOString(),
  receivedAt: at(minute).toISOString(),
  'position.latitude': 59.33,
  'position.longitude': 18.06,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, ...params },
});
async function send(positions: IngestPosition[]) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(newest + 5_000);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}
const unit = async (id: string) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, connected: true, lastSeenAt: at(0) });
/// What the camera's own notices said, which a unit with the sensors no longer reads.
const noticed = async (id: string, cameraSd: 'failing' | 'missing', cameraObstructed = true) =>
  await db
    .update(vehicle)
    .set({ cameraSd, cameraObstructed, cameraSdSince: at(0), cameraObstructedSince: at(0) })
    .where(eq(vehicle.id, id));

const query = async (text: string, params: unknown[]) =>
  (await rawQuery(text, params)).rows as Record<string, unknown>[];
/// Every reader at once, which must agree: the board, the answer, attention and the report.
async function camera(id: string) {
  const [one] = await listUnits([id]);
  if (!one) throw new Error(`no unit ${id}`);
  const answer = unitAnswer(one);
  const [report] = await fleetUnits(query).list([id]);
  const reasons = one.cameraHealth.reasons.map((r) => `${r.code}${r.channel ?? ''}`);
  expect(answer.cameraHealth).toEqual(one.cameraHealth);
  expect(report?.attrs).toMatchObject({
    sd: answer.cameraSd,
    obstructed: answer.cameraObstructed ? 'yes' : 'no',
    cameraStatus: one.cameraHealth.status,
    cameraReason: one.cameraHealth.reasons[0]?.code ?? '',
  });
  expect(
    needsAttention([(await db.select().from(vehicle).where(eq(vehicle.id, id)))[0]!]),
  ).toHaveLength(one.cameraHealth.status === 'attention' ? 1 : 0);
  return {
    sd: answer.cameraSd,
    obstructed: answer.cameraObstructed,
    status: one.cameraHealth.status,
    reasons,
  };
}

/// What the unit page shows for the template's Storage sensor.
const shown = async (id: string) =>
  (await latestReadings(id))?.find((s) => s.key === 't.storage.1')?.value;

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

describe('the card state a Storage sensor reads', () => {
  const storage = (digital: SensorDef['digital']) =>
    sensors.withDefaults({ id: 's', name: 'Storage', type: 'storage', formula: 'x', digital });
  const words = (on: string, onTone: 'red' | 'neutral', off = 'Off') => ({
    on: { word: on, tone: onTone },
    off: { word: off, tone: 'neutral' as const },
  });

  it('reads a plain on as failing and off as ok', () => {
    expect(sensors.sdStateOf(storage(sensors.ON_OFF), 1)).toBe('failing');
    expect(sensors.sdStateOf(storage(sensors.ON_OFF), 0)).toBe('ok');
    expect(sensors.sdStateOf(storage(null), 1)).toBe('failing');
  });

  it('reads a named word as the state it names, whatever its case', () => {
    expect(sensors.sdStateOf(storage(words('No card', 'neutral', 'OK')), 0)).toBe('ok');
    expect(sensors.sdStateOf(storage(words('MISSING', 'neutral')), 1)).toBe('missing');
    expect(sensors.sdStateOf(storage(words('Failing', 'neutral')), 1)).toBe('failing');
  });

  it('reads any other word as failing when red, else ok', () => {
    expect(sensors.sdStateOf(storage(words('Fault', 'red', 'OK')), 1)).toBe('failing');
    expect(sensors.sdStateOf(storage(words('No card', 'neutral')), 1)).toBe('ok');
  });

  it('reads no value as unknown', () => {
    expect(sensors.sdStateOf(storage(sensors.ON_OFF), null)).toBe('unknown');
  });
});

it('reads the card from the EH26 Storage sensor, over what the camera said', async () => {
  await unit('eh26');
  await noticed('eh26', 'missing', false);
  expect(await sensors.followTemplate('eh26', { templateId: 'eh26' })).not.toHaveProperty('error');
  await send([
    pos('eh26', 1, { 'storage.fault.bitmask': 0 }),
    pos('eh26', 2, { 'storage.fault.bitmask': 4 }),
  ]);
  expect(await camera('eh26')).toEqual({
    sd: 'failing',
    obstructed: false,
    status: 'attention',
    reasons: ['storage'],
  });
  const [row] = await db.select().from(vehicle).where(eq(vehicle.id, 'eh26'));
  expect(row?.sensorSdSince).toEqual(at(2));

  /// An older message delivered late changes nothing; a newer clear one clears it.
  await send([pos('eh26', 0, { 'storage.fault.bitmask': 0 })]);
  expect((await camera('eh26')).sd).toBe('failing');
  await send([pos('eh26', 3, { 'storage.fault.bitmask': 0 })]);
  expect(await camera('eh26')).toMatchObject({ sd: 'ok', status: 'working', reasons: [] });

  /// Off the template the unit keeps the sensor as its own, and without it the notices stand again.
  await sensors.followTemplate('eh26', { templateId: null });
  expect((await camera('eh26')).sd).toBe('ok');
  const [own] = await db
    .select({ id: sensor.id })
    .from(sensor)
    .where(and(eq(sensor.vehicleId, 'eh26'), eq(sensor.type, 'storage')));
  await sensors.deleteSensor('eh26', own?.id ?? '');
  expect((await camera('eh26')).sd).toBe('missing');
});

it('reads the EH26 Storage sensor as not available without its parameter', async () => {
  await unit('eh26-absent');
  await noticed('eh26-absent', 'failing', false);
  await sensors.followTemplate('eh26-absent', { templateId: 'eh26' });
  await send([pos('eh26-absent', 1)]);
  expect(await camera('eh26-absent')).toMatchObject({ sd: 'unknown', status: 'working' });
  expect(await shown('eh26-absent')).toBe('N/A');
  await send([pos('eh26-absent', 2, { 'storage.fault.bitmask': 0 })]);
  expect((await camera('eh26-absent')).sd).toBe('ok');
  await send([pos('eh26-absent', 3, { 'storage.fault.bitmask': 4 })]);
  expect((await camera('eh26-absent')).sd).toBe('failing');
  /// A later message without it leaves the last value read standing.
  await send([pos('eh26-absent', 4)]);
  expect((await camera('eh26-absent')).sd).toBe('failing');
  expect(await shown('eh26-absent')).toBe('Fault');
});

it('reads a Storage sensor that never had a value as unknown, not ok and not a fault', async () => {
  await unit('blank');
  await noticed('blank', 'failing', false);
  await sensors.createSensor('blank', { name: 'Card', type: 'storage', formula: 'io.card' });
  expect(await camera('blank')).toEqual({
    sd: 'unknown',
    obstructed: false,
    status: 'working',
    reasons: [],
  });
  await send([pos('blank', 1), pos('blank', 2)]);
  expect((await camera('blank')).sd).toBe('unknown');
});

it('names each channel its Lens covered sensors read covered', async () => {
  await unit('lens');
  await noticed('lens', 'failing', false);
  for (const channel of [1, 2])
    expect(
      await sensors.createSensor('lens', {
        name: `Lens ${channel}`,
        type: 'lensCovered',
        formula: `io.lens${channel}`,
        channel,
      }),
    ).not.toHaveProperty('error');
  expect(await camera('lens')).toMatchObject({ obstructed: false, reasons: ['storage'] });

  await send([pos('lens', 1, { 'io.lens1': 0, 'io.lens2': 1 })]);
  expect(await camera('lens')).toEqual({
    sd: 'failing',
    obstructed: true,
    status: 'attention',
    reasons: ['storage', 'lens_covered2'],
  });
  /// A channel the message did not mention keeps its state; one cleared drops out.
  await send([pos('lens', 2, { 'io.lens1': 1 })]);
  expect((await camera('lens')).reasons).toEqual(['storage', 'lens_covered1', 'lens_covered2']);
  await send([pos('lens', 3, { 'io.lens1': 0, 'io.lens2': 0 })]);
  expect(await camera('lens')).toMatchObject({ obstructed: false, reasons: ['storage'] });

  /// A changed sensor reads anew from the next message.
  await send([pos('lens', 4, { 'io.lens2': 1 })]);
  const [lens2] = await db
    .select({ id: sensor.id })
    .from(sensor)
    .where(and(eq(sensor.vehicleId, 'lens'), eq(sensor.name, 'Lens 2')));
  await sensors.changeSensor('lens', lens2?.id ?? '', { formula: 'io.cover2' });
  expect((await camera('lens')).reasons).toEqual(['storage']);
});

it('keeps the camera notices for a unit without those sensors', async () => {
  await unit('plain');
  await noticed('plain', 'failing');
  await send([pos('plain', 1, { 'storage.fault.bitmask': 0, 'io.lens1': 0 })]);
  expect(await camera('plain')).toEqual({
    sd: 'failing',
    obstructed: true,
    status: 'attention',
    reasons: ['storage', 'lens_covered'],
  });
});

it('reads a Storage sensor saved without words of its own as plain On and Off', async () => {
  await unit('plain-words');
  await sensors.createSensor('plain-words', { name: 'Card', type: 'storage', formula: 'io.card' });
  await send([pos('plain-words', 1, { 'io.card': 1 })]);
  expect((await camera('plain-words')).sd).toBe('failing');
  await send([pos('plain-words', 2, { 'io.card': 0 })]);
  expect((await camera('plain-words')).sd).toBe('ok');
});

it('reads messages without a fix, and judges a late one against every stored message', async () => {
  const noFix = (minute: number, params: Record<string, number>) => {
    const p = pos('no-fix', minute, params);
    return { ...p, params: { ...p.params, 'position.valid': false } } as IngestPosition;
  };
  await unit('no-fix');
  await sensors.followTemplate('no-fix', { templateId: 'eh26' });
  await send([noFix(1, { 'storage.fault.bitmask': 4 })]);
  expect((await camera('no-fix')).sd).toBe('failing');
  await send([noFix(5, { 'storage.fault.bitmask': 0 })]);
  expect((await camera('no-fix')).sd).toBe('ok');
  /// Older than the newest stored message, though newer than any fix: it changes nothing.
  await send([noFix(3, { 'storage.fault.bitmask': 4 })]);
  expect((await camera('no-fix')).sd).toBe('ok');
});

it('dates a state from the oldest message of its newest run', async () => {
  await unit('onset');
  await sensors.followTemplate('onset', { templateId: 'eh26' });
  await send([
    pos('onset', 1, { 'storage.fault.bitmask': 0 }),
    pos('onset', 2, { 'storage.fault.bitmask': 4 }),
    pos('onset', 3),
    pos('onset', 4, { 'storage.fault.bitmask': 4 }),
  ]);
  const since = async () =>
    (await db.select().from(vehicle).where(eq(vehicle.id, 'onset')))[0]?.sensorSdSince;
  expect(await since()).toEqual(at(2));
  await send([pos('onset', 5, { 'storage.fault.bitmask': 2 })]);
  expect(await since()).toEqual(at(2));
});

it('covers a channel when any of its Lens covered sensors reads on', async () => {
  await unit('two-lens');
  for (const name of ['A', 'B'])
    await sensors.createSensor('two-lens', {
      name,
      type: 'lensCovered',
      formula: `io.${name}`,
      channel: 1,
    });
  await send([pos('two-lens', 1, { 'io.A': 0, 'io.B': 1 })]);
  expect((await camera('two-lens')).reasons).toEqual(['lens_covered1']);
  await send([pos('two-lens', 2, { 'io.A': 0, 'io.B': 0 })]);
  expect((await camera('two-lens')).reasons).toEqual([]);
});

it('leaves the card as it is when an unrelated sensor is renamed', async () => {
  await unit('rename');
  await sensors.createSensor('rename', { name: 'Card', type: 'storage', formula: 'io.card' });
  await send([pos('rename', 1, { 'io.card': 1 })]);
  const [signal] = await db
    .select({ id: sensor.id })
    .from(sensor)
    .where(and(eq(sensor.vehicleId, 'rename'), eq(sensor.type, 'custom')));
  expect(
    await sensors.changeSensor('rename', signal?.id ?? '', { name: 'Bars' }),
  ).not.toHaveProperty('error');
  const [row] = await db.select().from(vehicle).where(eq(vehicle.id, 'rename'));
  expect([row?.sensorSd, row?.sensorSdSince]).toEqual(['failing', at(1)]);
});

it('reads a bounded number of rows for a prev() Storage sensor however long the history', async () => {
  const most = limits.sensors.lookBackPageMost;
  await unit('long');
  await sensors.createSensor('long', {
    name: 'Card',
    type: 'storage',
    formula: 'io.card ?? prev($[Card])',
  });
  /// A history that never said io.card, stored without the feed.
  await db.insert(telemetry).values(
    Array.from({ length: 60 }, (_, i) => ({
      ident: 'long',
      at: at(i),
      lat: 59.33,
      lon: 18.06,
      speedKmh: 0,
    })),
  );
  looked.clear();
  try {
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = 4;
    await send([pos('long', 61)]);
  } finally {
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = most;
  }
  expect(looked.get('long') ?? 0).toBeLessThanOrEqual(2 * 4);
  expect((await camera('long')).sd).toBe('unknown');
});
