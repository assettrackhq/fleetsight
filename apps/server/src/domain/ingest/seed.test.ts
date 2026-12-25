// A span in the middle of a history reads what one pass over the whole history would, however its
// messages arrived.
import type { IngestPosition } from '@routly/contract';
import { and, eq, lt } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const read = vi.hoisted(() => ({ pages: 0, rows: 0, evaluated: 0 }));
vi.mock('../sensors/index.js', async (load) => {
  const real = await load<typeof import('../sensors/index.js')>();
  const evaluateFrom: typeof real.evaluateFrom = (set, inputs, state) => {
    read.evaluated += inputs.length;
    return real.evaluateFrom(set, inputs, state);
  };
  return { ...real, evaluateFrom };
});
vi.mock('./lookBack.js', async (load) => {
  const real = await load<typeof import('./lookBack.js')>();
  const readPage: typeof real.readPage = async (...asked) => {
    const found = await real.readPage(...asked);
    read.pages += 1;
    for (const rows of found.values()) read.rows += rows.length;
    return found;
  };
  return { ...real, readPage };
});

const { db } = await import('../../db/client.js');
const { sensorChange, telemetry, vehicle } = await import('../../db/schema.js');
const { compileSet, evaluateAlong, withDefaults } = await import('../sensors/index.js');
const { apply } = await import('./ingest.js');
const { inputsFor, readRows } = await import('./lookBack.js');
const { lastCarried } = await import('./paramsRead.js');
const { runSpan } = await import('./seed.js');

const START = Date.UTC(2026, 4, 4, 8);
const at = (second: number) => new Date(START + second * 1_000);

/// The same numbers on every run.
function numbers(seed: number) {
  let n = seed;
  return () => {
    n = (n * 48_271) % 2_147_483_647;
    return n / 2_147_483_647;
  };
}

const position = (ident: string, second: number, params: IngestPosition['params']) => ({
  ident,
  timestamp: at(second).toISOString(),
  receivedAt: at(1_000).toISOString(),
  'position.latitude': 59.33,
  'position.longitude': 18.06,
  'position.speed': 20,
  'position.direction': 0,
  'position.altitude': 20,
  params,
});

const custom = (id: string, formula: string, more = {}) =>
  withDefaults({ id, name: id, type: 'custom', formula, ...more });
/// Each sensor in a set of its own: one the stored changes cannot answer has the whole history read,
/// which would hide a wrong answer for another.
const SETS = [
  custom('alarm', 'x.alarm'),
  custom('bounded', 'x.level', { min: 2 }),
  custom('two', 'x.alarm + x.level'),
  custom('never', 'x.never'),
  // Kept in a column of the message, not among the stored changes.
  custom('fix', 'position.fix'),
].map((def) => {
  const set = compileSet([
    def,
    custom('held', `$[${def.name}] ?? prev($[${def.name}])`),
    custom('change', `$[${def.name}] - prev($[${def.name}])`),
  ]);
  if ('error' in set) throw new Error(set.error);
  return { name: def.name, set };
});

it.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'equals one pass over a history of late reports, %i',
  async (n) => {
    const next = numbers(n * 7_919);
    const ident = `seed-${n}`;
    await db.insert(vehicle).values({ id: ident, ident, name: ident });
    const sent = Array.from({ length: 60 }, (_, i) => ({
      second: i,
      late: next() < 0.3,
      params: {
        ...(next() < 0.15 ? { 'position.valid': next() < 0.5 } : {}),
        ...(next() < 0.15 ? { 'x.alarm': Math.floor(next() * 2) } : {}),
        ...(next() < 0.15 ? { 'x.level': Math.floor(next() * 4) } : {}),
      },
    }));
    for (const one of [...sent.filter((m) => !m.late), ...sent.filter((m) => m.late)])
      await apply({
        gateway: 't',
        sentAt: at(1_000).toISOString(),
        positions: [position(ident, one.second, one.params)],
      });
    // Half of the histories begin before key sets were stored.
    if (n % 2 === 0)
      await db
        .update(telemetry)
        .set({ keysId: null })
        .where(and(eq(telemetry.ident, ident), lt(telemetry.at, at(15))));

    const rows = (await readRows([{ ident, bound: null }], 100, true)).get(ident) ?? [];
    expect(rows).toHaveLength(60);
    for (const { name, set } of SETS) {
      const [inputs = []] = await inputsFor([{ ident, set, rows }]);
      const whole = evaluateAlong(set, inputs);
      for (const from of [1, 5, 14, 20, 35, 50, 59]) {
        const { values } = await runSpan(ident, set, inputs.slice(from, from + 6));
        expect([name, from, values]).toEqual([name, from, whole.slice(from, from + 6)]);
      }
    }
  },
);

it('finds a need that only the first answer brings up, in a bounded read too', async () => {
  const ident = 'seed-later-need';
  await db.insert(vehicle).values({ id: ident, ident, name: ident });
  await apply({
    gateway: 't',
    sentAt: at(1_000).toISOString(),
    positions: [
      position(ident, 0, { 'x.alarm': 1, 'x.level': 1 }),
      ...Array.from({ length: 5 }, (_, i) => position(ident, i + 1, {})),
    ],
  });
  const set = compileSet([
    custom('a', 'x.alarm'),
    custom('b', 'x.level'),
    custom('both', 'prev($[a]) && prev($[b])'),
  ]);
  if ('error' in set) throw new Error(set.error);
  const rows = (await readRows([{ ident, bound: null }], 100, true)).get(ident) ?? [];
  const [inputs = []] = await inputsFor([{ ident, set, rows }]);
  const { values } = await runSpan(ident, set, inputs.slice(5), { bounded: true });
  expect(values[0]?.get('both')).toBe(1);
});

it('looks through no messages for a bounded read of a value a late message ended', async () => {
  const ident = 'seed-bounded';
  await db.insert(vehicle).values({ id: ident, ident, name: ident });
  for (const positions of [
    [position(ident, 0, { 'x.alarm': 1 }), position(ident, 20, {}), position(ident, 30, {})],
    [position(ident, 10, { 'x.alarm': 0 })],
  ])
    await apply({ gateway: 't', sentAt: at(1_000).toISOString(), positions });
  expect(await lastCarried(ident, ['x.alarm', 'x.never'], at(40), false)).toEqual(
    new Map([['x.alarm', 0]]),
  );
  // The newest stored change is the one written at 20 s to end the late report.
  expect(await lastCarried(ident, ['x.alarm', 'x.never'], at(40), true)).toEqual(
    new Map([['x.alarm', undefined]]),
  );
  expect(await lastCarried(ident, ['x.alarm'], at(15), true)).toEqual(new Map([['x.alarm', 0]]));
});

it('keeps the last value past the null stored to end a late report, as a full pass does', async () => {
  const ident = 'seed-ended-null';
  await db.insert(vehicle).values({ id: ident, ident, name: ident });
  for (const positions of [
    [0, 20, 30, 40, 50].map((second) => position(ident, second, {})),
    // The unit's only report of the alarm, and it arrives last.
    [position(ident, 10, { 'x.alarm': 1 })],
  ])
    await apply({ gateway: 't', sentAt: at(1_000).toISOString(), positions });
  const stored = await db
    .select({ at: sensorChange.at, value: sensorChange.value })
    .from(sensorChange)
    .where(and(eq(sensorChange.ident, ident), eq(sensorChange.key, 'x.alarm')))
    .orderBy(sensorChange.at);
  expect(stored).toEqual([
    { at: at(10), value: 1 },
    { at: at(20), value: null },
  ]);

  const set = compileSet([
    custom('alarm', 'x.alarm'),
    custom('before', 'prev($[alarm])'),
    // How an alert on an N9M alarm reads it: held until the recorder reports the end.
    custom('held', '$[alarm] ?? prev($[alarm])'),
  ]);
  if ('error' in set) throw new Error(set.error);
  const rows = (await readRows([{ ident, bound: null }], 100, true)).get(ident) ?? [];
  const [inputs = []] = await inputsFor([{ ident, set, rows }]);
  const whole = evaluateAlong(set, inputs);
  expect(whole.map((v) => [v.get('alarm'), v.get('before'), v.get('held')])).toEqual([
    [null, null, null],
    [1, null, 1],
    ...Array.from({ length: 4 }, () => [null, 1, 1]),
  ]);
  for (const bounded of [false, true])
    for (const from of [1, 2, 3, 4, 5])
      expect([
        bounded,
        from,
        (await runSpan(ident, set, inputs.slice(from), { bounded })).values,
      ]).toEqual([bounded, from, whole.slice(from)]);
});

it.each([true, false])(
  'walks back once for needs that come up in turn, bounded %s',
  async (bounded) => {
    const ident = `seed-chain-${bounded}`;
    await db.insert(vehicle).values({ id: ident, ident, name: ident });
    await apply({
      gateway: 't',
      sentAt: at(1_000).toISOString(),
      positions: [
        position(ident, 0, { 'x.alarm': 1, 'x.level': 1 }),
        ...Array.from({ length: 40 }, (_, i) => position(ident, i + 1, {})),
      ],
    });
    /// Of two parameters, so only the pages answer it.
    const links = ['a', 'b', 'c', 'd', 'e'];
    const cost = async (chain: string[], budget?: { left: number }) => {
      const set = compileSet([
        ...links.map((id) => custom(id, 'x.alarm + x.level')),
        custom('all', chain.map((id) => `prev($[${id}])`).join(' && ')),
      ]);
      if ('error' in set) throw new Error(set.error);
      const rows = (await readRows([{ ident, bound: null }], 100, true)).get(ident) ?? [];
      const [inputs = []] = await inputsFor([{ ident, set, rows }]);
      Object.assign(read, { pages: 0, rows: 0, evaluated: 0 });
      const { values } = await runSpan(ident, set, inputs.slice(40), { bounded, budget });
      return { value: values[0]?.get('all'), ...read };
    };
    const one = await cost(links.slice(0, 1));
    expect(one).toMatchObject({ value: 2, pages: 3, rows: 40 });
    /// The last report's lookup and the span itself are one message each, in every round.
    const all = { value: 1, pages: 3, rows: 40, evaluated: one.evaluated + 2 * (links.length - 1) };
    expect(await cost(links)).toEqual(all);
    const budget = { left: 1_000 };
    expect(await cost(links, budget)).toEqual(all);
    expect(budget.left).toBe(960);
  },
);
