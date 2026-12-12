// The parameters in force read for many units at once: what each window answers, and that it
// takes two statements however many windows there are, or none when no key is asked for.
import { PglitePreparedQuery } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { organization, sensorChange } = await import('../../db/schema.js');
const { acrossOrgs, withOrg } = await import('../../db/org.js');
const { paramsAlongMany } = await import('./paramsRead.js');

const t = (m: number) => new Date(Date.UTC(2026, 4, 6, 12, m));

let statements = 0;
const execute = PglitePreparedQuery.prototype.execute;
const asked = async <T>(run: () => Promise<T>): Promise<{ value: T; statements: number }> => {
  statements = 0;
  const value = await run();
  return { value, statements };
};

beforeAll(async () => {
  await db.insert(sensorChange).values([
    { ident: 'p1', key: 'ain.0', at: t(0), value: 1 },
    { ident: 'p1', key: 'ain.0', at: t(2), value: 2 },
    { ident: 'p1', key: 'ain.1', at: t(1), value: 'x' },
    { ident: 'p2', key: 'ain.0', at: t(0), value: 9 },
    { ident: 'p4', key: 'ain.0', at: t(0), value: 4 },
    { ident: 'p4', key: 'ain.0', at: t(2), value: null },
  ]);
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'other', name: 'Other' }).onConflictDoNothing(),
  );
  await withOrg('other', () =>
    db.insert(sensorChange).values([
      { ident: 'p1', key: 'ain.0', at: t(1), value: 99 },
      { ident: 'p1', key: 'ain.2', at: t(0), value: 'theirs' },
    ]),
  );
  PglitePreparedQuery.prototype.execute = function (
    this: unknown,
    ...args: Parameters<typeof execute>
  ) {
    statements += 1;
    return execute.apply(this as never, args);
  } as typeof execute;
});
afterAll(() => {
  PglitePreparedQuery.prototype.execute = execute;
});

it('reads the values in force for many units at once', async () => {
  const run = await asked(() =>
    paramsAlongMany([
      { ident: 'p1', times: [t(1), t(2), t(3)] },
      { ident: 'p2', times: [t(5)] },
    ]),
  );
  expect(run.value).toEqual([
    [
      { 'ain.0': 1, 'ain.1': 'x' },
      { 'ain.0': 2, 'ain.1': 'x' },
      { 'ain.0': 2, 'ain.1': 'x' },
    ],
    [{ 'ain.0': 9 }],
  ]);
  expect(run.statements).toBe(2);
});

it('reads only the keys asked for, and nothing when none are', async () => {
  expect(await paramsAlongMany([{ ident: 'p1', times: [t(3)] }], ['ain.1'])).toEqual([
    [{ 'ain.1': 'x' }],
  ]);
  const none = await asked(() => paramsAlongMany([{ ident: 'p1', times: [t(3)] }], []));
  expect(none).toEqual({ value: [[{}]], statements: 0 });
});

it('answers a unit asked twice in each of its windows, and an empty window with nothing', async () => {
  expect(
    await paramsAlongMany([
      { ident: 'p1', times: [t(0), t(1)] },
      { ident: 'p3', times: [t(1)] },
      { ident: 'p1', times: [] },
      { ident: 'p1', times: [t(2), t(4)] },
    ]),
  ).toEqual([
    [{ 'ain.0': 1 }, { 'ain.0': 1, 'ain.1': 'x' }],
    [{}],
    [],
    [
      { 'ain.0': 2, 'ain.1': 'x' },
      { 'ain.0': 2, 'ain.1': 'x' },
    ],
  ]);
});

it('narrows the changes inside a window too', async () => {
  expect(await paramsAlongMany([{ ident: 'p1', times: [t(1), t(3)] }], ['ain.0'])).toEqual([
    [{ 'ain.0': 1 }, { 'ain.0': 2 }],
  ]);
});

it('reads windows of one time each in one statement', async () => {
  const run = await asked(() =>
    paramsAlongMany([
      { ident: 'p1', times: [t(3)] },
      { ident: 'p2', times: [t(3)] },
    ]),
  );
  expect(run).toEqual({ value: [[{ 'ain.0': 2, 'ain.1': 'x' }], [{ 'ain.0': 9 }]], statements: 1 });
});

it('drops a key from the change that cleared it, inside a window and at its start', async () => {
  expect(
    await paramsAlongMany([
      { ident: 'p4', times: [t(1), t(2), t(3)] },
      { ident: 'p4', times: [t(3)] },
    ]),
  ).toEqual([[{ 'ain.0': 4 }, {}, {}], [{}]]);
});

it("leaves another organisation's changes out", async () => {
  expect(await paramsAlongMany([{ ident: 'p1', times: [t(0), t(1)] }])).toEqual([
    [{ 'ain.0': 1 }, { 'ain.0': 1, 'ain.1': 'x' }],
  ]);
});
