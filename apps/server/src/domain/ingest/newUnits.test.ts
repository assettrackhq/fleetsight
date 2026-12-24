// A unit heard for the first time: which of them wait for a recompute, and what the wait costs a batch.
import type { IngestBatch, IngestPosition } from '@routly/contract';
import { and, eq } from 'drizzle-orm';
import { PglitePreparedQuery } from 'drizzle-orm/pglite';
import { afterEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { calcState, sensor, vehicle } = await import('../../db/schema.js');
const { pendingReplays, REPLAY, requestReplay, savePending, savePendingState } = await import(
  '../../adapters/engine/index.js'
);
const { ingestBatch } = await import('./index.js');
const { toUtc } = await import('../core/index.js');

const START = Date.now() - 10 * 60_000;
const at = (seconds: number) => new Date(START + seconds * 1000);

const fix = (ident: string, seconds: number, valid = true): IngestPosition => ({
  ident,
  timestamp: at(seconds).toISOString(),
  receivedAt: at(seconds).toISOString(),
  'position.latitude': 59 + seconds / 100_000,
  'position.longitude': 18,
  'position.speed': 40,
  'position.direction': 90,
  'position.altitude': 10,
  params: { 'position.valid': valid, 'jt808.status': 3 },
});

const opened = (ident: string, seconds: number) => ({
  id: `${ident}-${seconds}`,
  ident,
  at: at(seconds).toISOString(),
  event: 'session.opened' as const,
  protocol: 'jt808' as const,
});

const send = (part: Partial<IngestBatch>) =>
  ingestBatch({ gateway: 'test', sentAt: new Date().toISOString(), ...part } as IngestBatch);

const units = (ids: string[]) =>
  db.insert(vehicle).values(ids.map((id) => ({ id, ident: id, name: id })));

const waits = async (id: string) => (await pendingReplays([id])).has(id);

afterEach(() => {
  vi.restoreAllMocks();
});

it('asks no recompute for a unit whose session opens before it sent anything', async () => {
  await units(['n-silent', 'n-talking']);
  /// Another unit's messages are not its history.
  await send({ positions: [fix('n-talking', 0)] });
  await send({ log: [opened('n-silent', 0)] });
  expect(await waits('n-silent')).toBe(false);
  const sensors = await db.select().from(sensor).where(eq(sensor.vehicleId, 'n-silent'));
  expect(sensors.some((one) => one.formula.includes('jt808.'))).toBe(true);
});

it('asks none when the first messages come in the batch that opens the session', async () => {
  await units(['n-together']);
  await send({
    log: [opened('n-together', 0)],
    positions: [fix('n-together', 1), fix('n-together', 11)],
  });
  expect(await waits('n-together')).toBe(false);
  /// Fed with the sensors the same batch brought.
  const states = await db.select().from(calcState).where(eq(calcState.deviceKey, 'n-together'));
  expect(states.map((row) => row.name)).toContain('interval:trip');
});

it.each([
  ['in an earlier batch', true, []],
  ['in an earlier batch, with more in this one', true, [20, 30]],
  ['in an earlier batch, none of them a fix', false, [20]],
])('recomputes a unit that was heard %s', async (name, valid, more) => {
  const id = `n-heard-${name.length}`;
  await units([id]);
  await send({ positions: [fix(id, 0, valid), fix(id, 10, valid)] });
  expect(await waits(id)).toBe(false);
  await send({ log: [opened(id, 15)], positions: more.map((seconds) => fix(id, seconds)) });
  expect(await waits(id)).toBe(true);
});

it('records what the live feed judged in as many statements for forty units as for four', async () => {
  const cost = async (prefix: string, count: number) => {
    const ids = Array.from({ length: count }, (_, i) => `${prefix}-${i}`);
    await units(ids);
    await send({ positions: ids.map((id) => fix(id, 0)) });
    for (const id of ids) await requestReplay(id, new Date(0));
    const execute = vi.spyOn(PglitePreparedQuery.prototype, 'execute');
    await send({ positions: ids.map((id) => fix(id, 10)) });
    const statements = execute.mock.calls.length;
    execute.mockRestore();
    const pending = await pendingReplays(ids);
    expect([...pending.values()].map((one) => one.live)).toEqual(
      ids.map(() => at(10).toISOString()),
    );
    return statements;
  };
  const few = await cost('n-few', 4);
  expect(await cost('n-many', 40)).toBe(few);
});

it('learns the clocks of forty new units in as many statements as of four', async () => {
  const cost = async (prefix: string, count: number) => {
    const ids = Array.from({ length: count }, (_, i) => `${prefix}-${i}`);
    await units(ids);
    /// Every other camera's clock runs two hours ahead.
    const ahead = (i: number) => (i % 2 ? 2 * 3_600_000 : 0);
    const execute = vi.spyOn(PglitePreparedQuery.prototype, 'execute');
    await toUtc({
      gateway: 'test',
      sentAt: new Date().toISOString(),
      positions: ids.map((id, i) => ({
        ...fix(id, 0),
        timestamp: new Date(at(0).getTime() + ahead(i)).toISOString(),
        kind: 'live' as const,
      })),
    });
    const statements = execute.mock.calls.length;
    execute.mockRestore();
    const clocks = await db.select().from(calcState).where(eq(calcState.name, 'clock'));
    const byUnit = new Map(clocks.map((row) => [row.deviceKey, row.state]));
    expect(ids.map((id) => byUnit.get(id))).toEqual(ids.map((_, i) => ({ offsetMs: ahead(i) })));
    return statements;
  };
  const few = await cost('c-few', 4);
  expect(await cost('c-many', 40)).toBe(few);
});

it('moves each row on by itself and leaves the others as they were', async () => {
  const ids = ['s-first', 's-on', 's-back', 's-unheard', 's-other'];
  await units(ids);
  const base = { from: at(0).toISOString(), ask: 'ask', askedAt: at(0).toISOString() };
  const unheard: [string, string][] = [[at(1).toISOString(), at(2).toISOString()]];
  const live = { live: at(20).toISOString(), liveFrom: at(10).toISOString() };
  const stamp = at(5);
  await db.insert(calcState).values(
    ids.map((deviceKey) => ({
      deviceKey,
      name: REPLAY,
      state: deviceKey === 's-first' ? { ...base, unheard } : { ...base, ...live },
      updatedAt: stamp,
    })),
  );
  await db.insert(calcState).values({ deviceKey: 's-on', name: 'other', state: { kept: 1 } });

  await savePending([
    ['s-first', { ...base, unheard }, { placed: [at(30), at(25)] }],
    ['s-on', { ...base, ...live }, { placed: [at(30), at(25)] }],
    ['s-back', { ...base, ...live }, { placed: [at(15), at(12)] }],
    ['s-gone', { ...base }, { placed: [at(30), at(25)] }],
  ]);
  await savePendingState('s-unheard', { ...base, ...live, unheard });

  const rows = await pendingReplays([...ids, 's-gone']);
  expect(Object.fromEntries(rows)).toEqual({
    's-first': { ...base, unheard, live: at(30).toISOString(), liveFrom: at(25).toISOString() },
    's-on': { ...base, live: at(30).toISOString(), liveFrom: live.liveFrom },
    's-back': { ...base, ...live },
    's-unheard': { ...base, ...live, unheard },
    's-other': { ...base, ...live },
  });
  const [other] = await db
    .select()
    .from(calcState)
    .where(and(eq(calcState.deviceKey, 's-on'), eq(calcState.name, 'other')));
  expect(other?.state).toEqual({ kept: 1 });
  /// The rounds go by this time, and hearing a unit is not its turn.
  const [turn] = await db
    .select()
    .from(calcState)
    .where(and(eq(calcState.deviceKey, 's-on'), eq(calcState.name, REPLAY)));
  expect(turn?.updatedAt).toEqual(stamp);
});
