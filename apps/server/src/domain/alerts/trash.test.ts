import { beforeEach, expect, it } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { alert, alertFiring, trash } = await import('../../db/schema.js');
const { deleteAlert } = await import('./index.js');
const { restoreFromTrash, trashPage } = await import('../trash/index.js');

const by = { id: 'u-trash', name: 'Kim' };

beforeEach(async () => {
  await db.delete(trash);
});

it('puts an alert in the trash, unlinks its firings and points them back on restore', async () => {
  await db.insert(alert).values({
    id: 'alert-trash',
    name: 'Speeding',
    enabled: true,
    level: 'high',
    units: { unitIds: [], groupIds: [] },
    trigger: { kind: 'speed', test: 'above', above: 90 },
    filters: [],
    timing: { forAtLeastS: 30, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null },
    edges: ['start', 'end'],
    actions: [{ kind: 'task', assignee: null, note: '' }],
  });
  await db.insert(alertFiring).values({
    id: 'firing-trash',
    alertId: 'alert-trash',
    alertName: 'Speeding',
    level: 'high',
    unitName: 'Van',
    key: 'alert:alert-trash:t-1',
    at: new Date('2026-01-01T00:00:00Z'),
    edge: 'start',
    trigger: { speed: 97 },
    status: 'fired',
  });

  const gone = await deleteAlert('alert-trash', by);
  expect(gone).toMatchObject({ id: 'alert-trash', name: 'Speeding' });
  expect(await db.select().from(alert).where(eq(alert.id, 'alert-trash'))).toEqual([]);
  expect(
    (await db.select().from(alertFiring).where(eq(alertFiring.id, 'firing-trash')))[0]?.alertId,
  ).toBeNull();

  const item = (await trashPage()).items.find((one) => one.recordId === 'alert-trash')!;
  expect(item).toMatchObject({
    kind: 'alert',
    label: 'Speeding',
    deletedBy: by.id,
    deletedByName: by.name,
  });

  expect(await restoreFromTrash(item.id)).toMatchObject({ item: { recordId: 'alert-trash' } });
  expect(await db.select().from(alert).where(eq(alert.id, 'alert-trash'))).toHaveLength(1);
  expect(
    (await db.select().from(alertFiring).where(eq(alertFiring.id, 'firing-trash')))[0]?.alertId,
  ).toBe('alert-trash');
});
