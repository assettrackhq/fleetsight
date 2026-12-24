// A held jump beside the sensor alerts that hear messages without a place: its carry is the placed
// thread's alone, and both threads judge a jump alike, live and wherever a chunk ends.
import type { IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, calcState, interval, vehicle } = await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const { createSensor } = await import('../sensors/index.js');
const { pendingReplays, requestReplay, runReplays, storedFixes, storedMessages } = await import(
  '../../adapters/engine/index.js'
);
const { and, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const at = (second: number) => new Date(START + second * 1_000);
const iso = (second: number) => at(second).toISOString();

const units = limits.units as {
  replayChunk: number;
  replayChunksPerSweep: number;
  replayMostFailures: number;
};
const kept = { ...units };

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  Object.assign(units, kept);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/// A unit with a one-minute gap and an alert on its alarm, as if both were there from the start.
async function watched(id: string): Promise<string> {
  await db
    .insert(vehicle)
    .values({ id, ident: id, name: id, protocol: 'jt808', trip: { gapMinutes: 1 } });
  await createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      timing: { forAtLeastS: 0, ignoreUnderS: 0 },
      units: { unitIds: [id], groupIds: [] },
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return `alert-${saved.id}`;
}

/// A fix on the unit's road, or a degree north of it, with what it says of the alarm.
const fix = (ident: string, second: number, away = false, alarm?: boolean): IngestPosition => ({
  ident,
  timestamp: iso(second),
  receivedAt: iso(second),
  'position.latitude': 59.33 + second / 10_000 + (away ? 1 : 0),
  'position.longitude': 18.06,
  'position.speed': 40,
  'position.direction': 0,
  'position.altitude': 20,
  params: {
    'position.valid': true,
    'jt808.status': 1,
    ...(alarm === undefined ? {} : { 'io.alarm': alarm }),
  },
});

async function send(second: number, ...positions: IngestPosition[]) {
  vi.setSystemTime(at(second));
  await ingestBatch({
    gateway: 't',
    sentAt: iso(second),
    positions: positions.map((one) => ({ ...one, receivedAt: iso(second) })),
  });
}

const row = async (id: string) => (await pendingReplays([id])).get(id);

const settle = async (id: string, second: number) => {
  for (let n = 0; n < 100 && (await row(id)); n += 1) await runReplays(at(second));
  expect(await row(id)).toBeUndefined();
};

async function carry(id: string) {
  const [found] = await db
    .select()
    .from(calcState)
    .where(and(eq(calcState.deviceKey, id), eq(calcState.name, 'live-jump')));
  const state = found?.state as { prior: { at: string }; message: { timestamp: string } };
  return found && [state.prior.at, state.message.timestamp];
}

/// Fixes every ten seconds to 60, then one that jumps at 70 and is held.
async function heldAt70(id: string): Promise<string> {
  const slug = await watched(id);
  await send(70, ...[0, 10, 20, 30, 40, 50, 60].map((s) => fix(id, s)), fix(id, 70, true));
  expect(await carry(id)).toEqual([iso(60), iso(70)]);
  return slug;
}

it('leaves the held jump alone when the heard thread is restarted', async () => {
  const id = 'jump-heard-restart';
  await heldAt70(id);
  units.replayChunk = 2;
  units.replayChunksPerSweep = 1;
  await requestReplay(id, at(0), undefined, true);
  await runReplays(at(71));
  expect((await row(id))?.heard?.next).toBeDefined();
  await requestReplay(id, at(0), undefined, true);
  expect((await row(id))?.heard?.next).toBeUndefined();
  expect(await carry(id)).toEqual([iso(60), iso(70)]);
  await settle(id, 72);
  expect(await carry(id)).toEqual([iso(60), iso(70)]);
});

it('leaves the held jump alone when the heard thread is given up', async () => {
  const id = 'jump-heard-given-up';
  await heldAt70(id);
  Object.assign(units, { replayChunk: 2, replayChunksPerSweep: 1, replayMostFailures: 2 });
  await requestReplay(id, at(0), undefined, true);
  await runReplays(at(71));
  expect((await row(id))?.began).toBeDefined();
  vi.spyOn(storedMessages, 'chunk').mockRejectedValue(new Error('heard broke'));
  await settle(id, 72);
  expect(await carry(id)).toEqual([iso(60), iso(70)]);
});

it('drops the held jump when the placed thread begins, and saves the one it holds itself', async () => {
  const id = 'jump-placed-begins';
  await heldAt70(id);
  Object.assign(units, { replayChunk: 2, replayChunksPerSweep: 1 });
  await requestReplay(id, at(0));
  await runReplays(at(71));
  expect((await row(id))?.next).toBeDefined();
  expect(await carry(id)).toBeUndefined();
  await settle(id, 72);
  expect(await carry(id)).toEqual([iso(60), iso(70)]);
});

it('leaves no carry behind a recompute that rejected a jump on its way', async () => {
  const id = 'jump-rejected-on-the-way';
  await watched(id);
  await send(
    60,
    ...[0, 10, 20].map((s) => fix(id, s)),
    fix(id, 30, true),
    fix(id, 40),
    fix(id, 50),
  );
  Object.assign(units, { replayChunk: 2, replayChunksPerSweep: 1 });
  await requestReplay(id, at(0));
  for (let n = 0; n < 20 && !(await row(id))?.held; n += 1) await runReplays(at(61));
  expect(await carry(id)).toEqual([iso(20), iso(30)]);
  await settle(id, 62);
  expect(await carry(id)).toBeUndefined();
});

it('leaves no carry behind a placed thread given up after a chunk that held a jump', async () => {
  const id = 'jump-placed-given-up';
  await watched(id);
  await send(
    60,
    ...[0, 10, 20].map((s) => fix(id, s)),
    fix(id, 30, true),
    fix(id, 40),
    fix(id, 50),
  );
  Object.assign(units, { replayChunk: 2, replayChunksPerSweep: 1, replayMostFailures: 2 });
  await requestReplay(id, at(0));
  for (let n = 0; n < 20 && !(await row(id))?.held; n += 1) await runReplays(at(61));
  expect(await carry(id)).toEqual([iso(20), iso(30)]);
  const broken = vi.spyOn(storedFixes, 'chunk').mockRejectedValue(new Error('placed broke'));
  for (let n = 0; n < 20 && (await row(id)) && !(await row(id))?.givenUp; n += 1)
    await runReplays(at(62));
  expect(await carry(id)).toBeUndefined();
  broken.mockRestore();
  await settle(id, 63);
  expect(await carry(id)).toBeUndefined();
});

it('keeps the held jump of a placed thread given up before it began', async () => {
  const id = 'jump-never-began';
  await heldAt70(id);
  Object.assign(units, { replayMostFailures: 2 });
  await requestReplay(id, at(0));
  vi.spyOn(storedFixes, 'before').mockRejectedValue(new Error('placed broke'));
  await settle(id, 71);
  expect(await carry(id)).toEqual([iso(60), iso(70)]);
});

/// The alarm goes on at the fix that jumps, so its episode says where the heard thread put that fix.
const alarmed = (id: string, confirmed: boolean) => [
  fix(id, 0, false, false),
  fix(id, 10, false, false),
  fix(id, 20, true, true),
  fix(id, 30, confirmed, true),
  fix(id, 40, confirmed, false),
];

const wholeOf = async (id: string, type: string) =>
  (await db.select().from(interval).where(eq(interval.vehicleId, id)))
    .filter((one) => one.type === type)
    .map(({ begin, end, metrics }) => ({ begin, end, metrics }));

it.each([
  ['confirms', true, 60.332],
  ['rejects', false, 59.333],
] as const)(
  'hears a jump as the placed thread keeps it when the next fix %s it, live and in chunks of any size',
  async (verdict, confirmed, startLat) => {
    const once = `jump-once-${verdict}`;
    const slug = await watched(once);
    await send(45, ...alarmed(once, confirmed));
    const whole = await wholeOf(once, slug);
    expect(whole).toEqual([
      { begin: at(20), end: at(30), metrics: expect.objectContaining({ startLat }) },
    ]);
    for (const chunk of [1, 2, 3]) {
      units.replayChunk = chunk;
      await requestReplay(once, at(0));
      await settle(once, 50);
      expect(await wholeOf(once, slug), `chunks of ${chunk}`).toEqual(whole);
    }
    Object.assign(units, kept);

    const live = `jump-live-${verdict}`;
    const liveSlug = await watched(live);
    for (const one of alarmed(live, confirmed))
      await send((Date.parse(one.timestamp) - START) / 1_000 + 1, one);
    await settle(live, 50);
    expect(await wholeOf(live, liveSlug)).toEqual(whole);
  },
);

/// The alarm goes on at the fix between two that jump: judged from the first of them, it would be the
/// one that does.
it('judges a chunk that starts after a rejected jump from the last fix kept', async () => {
  const id = 'jump-before-chunk';
  const slug = await watched(id);
  await send(
    55,
    fix(id, 0, false, false),
    fix(id, 10, false, false),
    fix(id, 20, true, false),
    fix(id, 30, false, true),
    fix(id, 40, true, true),
    fix(id, 50, false, false),
  );
  const whole = await wholeOf(id, slug);
  expect(whole).toEqual([
    { begin: at(30), end: at(40), metrics: expect.objectContaining({ startLat: 59.333 }) },
  ]);
  for (const chunk of [1, 2, 3]) {
    units.replayChunk = chunk;
    await requestReplay(id, at(0));
    await settle(id, 60);
    expect(await wholeOf(id, slug), `chunks of ${chunk}`).toEqual(whole);
  }
});

it('hears a fix again when the one that confirms it comes after the heard thread passed it', async () => {
  const id = 'jump-late-confirm';
  const slug = await watched(id);
  const all = alarmed(id, true);
  await send(21, ...all.slice(0, 3));
  units.replayChunksPerSweep = 1;
  await requestReplay(id, at(0));
  for (let n = 0; n < 20 && !(await row(id))?.heard?.held; n += 1) await runReplays(at(22));
  expect((await row(id))?.heard?.held).toBe(iso(20));
  await send(41, ...all.slice(3));
  await settle(id, 42);
  const heard = await wholeOf(id, slug);
  await requestReplay(id, at(0));
  await settle(id, 50);
  expect(heard).toHaveLength(1);
  expect(heard).toEqual(await wholeOf(id, slug));
});
