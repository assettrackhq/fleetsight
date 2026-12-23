// What deleting a dashboard or a saved report does: the record and its shares go to the trash, and a
// restore brings both back with the same ids.
import { beforeEach, expect, it } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { dashboardShare, savedReport, trash } = await import('../../db/schema.js');
const { restoreFromTrash, trashPage } = await import('../trash/index.js');
const { getDashboard, removeDashboard, saveDashboard } = await import('./dashboard.js');
const { deleteSavedReport, getSavedReport, saveReport } = await import('./report.js');

const ME = { id: 'u1', name: 'Owner' };
const by = { id: ME.id, name: ME.name };
const WINDOW = { from: '2026-03-01', to: '2026-03-07' };

beforeEach(async () => {
  await db.delete(trash);
});

it('sends a dashboard and its shares to the trash and restores both', async () => {
  const saved = await saveDashboard('Week', { parameters: WINDOW, cards: [] }, ME);
  if ('error' in saved) throw new Error(saved.error);
  const shareId = `share-${saved.id}`;
  await db.insert(dashboardShare).values({
    id: shareId,
    dashboardId: saved.id,
    token: `token-${saved.id}`,
    passwordHash: 'hash',
    expiresAt: new Date(Date.now() + 86_400_000),
  });

  expect(await removeDashboard(saved.id, ME.id, by)).toBe(true);
  expect(await getDashboard(saved.id)).toBeUndefined();
  expect(await db.select().from(dashboardShare).where(eq(dashboardShare.id, shareId))).toEqual([]);

  const [item] = (await trashPage()).items;
  expect(item).toMatchObject({
    kind: 'dashboard',
    recordId: saved.id,
    label: 'Week',
    deletedBy: ME.id,
    deletedByName: ME.name,
  });

  const restored = await restoreFromTrash(item!.id);
  expect(restored && 'item' in restored).toBe(true);
  expect((await getDashboard(saved.id))?.id).toBe(saved.id);
  expect(await db.select().from(dashboardShare).where(eq(dashboardShare.id, shareId))).toHaveLength(
    1,
  );
  expect((await trashPage()).items).toEqual([]);
});

it('sends a saved report to the trash and restores it', async () => {
  const saved = await saveReport('Units', { source: 'units', columns: ['unit'] }, ME);
  if ('error' in saved) throw new Error(saved.error);

  expect(await deleteSavedReport(saved.id, by)).toBe(true);
  expect(await getSavedReport(saved.id)).toBeUndefined();
  expect(await db.select().from(savedReport).where(eq(savedReport.id, saved.id))).toEqual([]);

  const [item] = (await trashPage()).items;
  expect(item).toMatchObject({
    kind: 'saved_report',
    recordId: saved.id,
    label: 'Units',
    deletedBy: ME.id,
    deletedByName: ME.name,
  });

  expect(await restoreFromTrash(item!.id)).toMatchObject({
    item: { kind: 'saved_report', recordId: saved.id },
  });
  const back = await getSavedReport(saved.id);
  expect(back).toMatchObject({ id: saved.id, name: 'Units', createdBy: ME.id });
  expect(back?.spec).toEqual(saved.spec);
  expect((await trashPage()).items).toEqual([]);
});
