import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { audit } = await import('../../db/schema.js');
const { listAudit } = await import('./audit.js');
const { writeView } = await import('../../infra/audit.js');

await db.insert(audit).values([
  {
    id: 'a1',
    at: new Date('2026-12-01T10:00:00Z'),
    actorName: 'Kim',
    action: 'media.share',
    target: 'm1',
  },
  { id: 'a2', at: new Date('2026-12-02T10:00:00Z'), actorName: 'Alex', action: 'keys.revoke' },
  {
    id: 'a3',
    at: new Date('2026-12-03T10:00:00Z'),
    actorName: 'Kim',
    action: 'media.delete',
    target: 'm2',
  },
  {
    id: 'a4',
    at: new Date('2026-12-04T10:00:00Z'),
    actorName: 'Sam',
    actorKind: 'agent',
    action: 'trip.note',
  },
]);

const ids = async (filter: Partial<Parameters<typeof listAudit>[0]>) =>
  (await listAudit({ action: '', q: '', page: 1, pageSize: 50, ...filter }, 'UTC')).rows.map(
    (r) => r.id,
  );

it('lists newest first unless asked otherwise', async () => {
  expect(await ids({})).toEqual(['a4', 'a3', 'a2', 'a1']);
  expect(await ids({ sort: 'at', dir: 'asc' })).toEqual(['a1', 'a2', 'a3', 'a4']);
});

it('orders by actor with time breaking the tie, newest first', async () => {
  expect(await ids({ sort: 'actor', dir: 'asc' })).toEqual(['a2', 'a3', 'a1', 'a4']);
});

it('matches any of several action prefixes, and one actor exactly', async () => {
  expect(await ids({ action: 'keys.,media.delete' })).toEqual(['a3', 'a2']);
  expect(await ids({ actor: 'Kim' })).toEqual(['a3', 'a1']);
  expect(await ids({ actor: 'Ki' })).toEqual([]);
});

it('splits people from agents by the kind the row keeps', async () => {
  expect(await ids({ kind: 'agent' })).toEqual(['a4']);
  expect(await ids({ kind: 'person' })).toEqual(['a3', 'a2', 'a1']);
});

it('matches any of several targets exactly', async () => {
  expect(await ids({ target: 'm1, m2' })).toEqual(['a3', 'a1']);
  expect(await ids({ target: 'm' })).toEqual([]);
});

it('keeps one row for a look repeated within the window, and one per person', async () => {
  const look = { actorId: 'u-kim', actorName: 'Kim', action: 'media.view', target: 'm9' };
  await writeView(look);
  await writeView(look);
  await writeView({ ...look, actorId: 'u-sam', actorName: 'Sam' });
  const rows = (await db.select().from(audit)).filter((row) => row.target === 'm9');
  expect(rows.map((row) => row.actorName).sort()).toEqual(['Kim', 'Sam']);
});
