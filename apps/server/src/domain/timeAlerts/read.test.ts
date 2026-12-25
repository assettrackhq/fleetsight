import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { timeAlert, timeOccurrence } = await import('../../db/schema.js');
const { listTimeOccurrences } = await import('./read.js');

// Forty clock alerts share every nine o'clock wall in the shared history. The unique constraint
// allows one occurrence per alert and wall, so five dates give the two hundred rows here.
const ALERT_IDS = Array.from(
  { length: 40 },
  (_, index) => `history-alert-${String(index).padStart(2, '0')}`,
);
const WALLS = [
  '2026-01-04T09:00',
  '2026-01-05T09:00',
  '2026-01-06T09:00',
  '2026-01-07T09:00',
  '2026-01-08T09:00',
];
const occurrences = WALLS.flatMap((wall) =>
  ALERT_IDS.map((alertId) => ({
    alertId,
    alertName: alertId,
    wall,
    zone: 'UTC',
    scheduledAt: new Date(`${wall}:00.000Z`),
    subject: `Subject for ${alertId}`,
    body: 'Fixed body',
    recipients: [],
  })),
);
// Insertion order is deliberately unrelated to the id order so an unordered tie cannot pass.
const rows = occurrences.map((row, index) => ({
  ...row,
  id: `history-occurrence-${String((index * 37) % 200).padStart(3, '0')}`,
}));
await db.insert(timeAlert).values(
  ALERT_IDS.map((id) => ({
    id,
    name: id,
    wallTime: '09:00',
    days: [1, 2, 3, 4, 5, 6, 7],
    subject: `Subject for ${id}`,
    body: 'Fixed body',
    recipientIds: [],
    createdBy: 'history-owner',
  })),
);
await db.insert(timeOccurrence).values(rows);

const expectedIds = (alertId: string | null) =>
  rows
    .filter((row) => alertId === null || row.alertId === alertId)
    .sort((a, b) => {
      if (a.wall !== b.wall) return a.wall < b.wall ? 1 : -1;
      return a.id < b.id ? 1 : -1;
    })
    .map((row) => row.id);

async function paginate(alertId: string | null, pageSize: number) {
  const ids: string[] = [];
  let pages = 0;
  for (let page = 1; ; page += 1) {
    const result = await listTimeOccurrences(alertId, page, pageSize);
    expect(result).toMatchObject({ page, pageSize, total: alertId === null ? 200 : 5 });
    ids.push(...result.occurrences.map((one) => one.id));
    pages += 1;
    if (result.occurrences.length < pageSize || ids.length >= result.total) break;
  }
  return { ids, pages };
}

it('pages equal shared walls in one deterministic id tiebroken order', async () => {
  const expected = expectedIds(null);
  const twenty = await paginate(null, 20);
  const fifty = await paginate(null, 50);
  expect(twenty.pages).toBe(10);
  expect(fifty.pages).toBe(4);
  expect(twenty.ids).toHaveLength(200);
  expect(fifty.ids).toHaveLength(200);
  expect(new Set(twenty.ids).size).toBe(200);
  expect(new Set(fifty.ids).size).toBe(200);
  expect(twenty.ids).toEqual(expected);
  expect(fifty.ids).toEqual(expected);
  expect(twenty.ids).toEqual(fifty.ids);
  const repeated = await paginate(null, 20);
  expect(repeated.ids).toEqual(twenty.ids);
});

it('keeps one alert history complete and ordered beside the shared history', async () => {
  const alertId = ALERT_IDS[7]!;
  const expected = expectedIds(alertId);
  const two = await paginate(alertId, 2);
  const three = await paginate(alertId, 3);
  expect(two.pages).toBe(3);
  expect(three.pages).toBe(2);
  expect(two.ids).toEqual(expected);
  expect(three.ids).toEqual(expected);
  expect(two.ids).toEqual(three.ids);
});
