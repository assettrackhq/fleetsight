// The views of a unit's General tab, whichever units they are for, kept whole as one settings row:
// they are only ever read and written together, and their order is the order of the tabs. A save
// merges by view id so two people editing different views keep each other's work; a change over a
// view's newer version is refused. A deleted view stays in the same row, with its cards and target,
// until its purge date, and a save may restore it.

import { isDeepStrictEqual } from 'node:util';
import { type DeletedUnitView, type UnitView, unitViews, unitViewsIn } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { setting } from '../../db/schema.js';

const KEY = 'unitViews';

/// A view stored before versions existed has none; reading gives it 1, and the next write keeps it.
const versioned = (view: unknown): unknown =>
  view && typeof view === 'object' && !('version' in view) ? { ...view, version: 1 } : view;

function storedOf(value: unknown): { views: UnitView[]; deleted: DeletedUnitView[] } {
  const raw = value as { views?: unknown; deleted?: unknown } | null | undefined;
  const views = Array.isArray(raw?.views) ? raw.views.map(versioned) : [];
  const deleted = Array.isArray(raw?.deleted) ? raw.deleted : [];
  const parsed = unitViews.safeParse({ views, deleted });
  return parsed.success ? parsed.data : { views: [], deleted: [] };
}

/** What is stored, or no views when nothing is or what is stored no longer reads. */
export async function readUnitViews(): Promise<{ views: UnitView[]; deleted: DeletedUnitView[] }> {
  const row = (await db.select(columns(setting)).from(setting).where(eq(setting.key, KEY)))[0];
  return storedOf(row?.value);
}

const sameContent = (a: UnitView, b: UnitView) =>
  a.name === b.name &&
  isDeepStrictEqual(a.shownOn ?? null, b.shownOn ?? null) &&
  isDeepStrictEqual(a.cards, b.cards);

/** The views named in `order` first in that order, then any stored view the save did not name. */
function inOrder(views: UnitView[], order: string[]): UnitView[] {
  const byId = new Map(views.map((v) => [v.id, v]));
  const listed = order.flatMap((id) => {
    const one = byId.get(id);
    return one ? [one] : [];
  });
  const named = new Set(listed.map((v) => v.id));
  return [...listed, ...views.filter((v) => !named.has(v.id))];
}

export type UnitViewsResult =
  | { views: UnitView[]; deleted: DeletedUnitView[] }
  | { error: string }
  | { conflict: string };

/**
 * Applies one save: views it adds or changes by id, views it deletes at the version it read,
 * deleted views it restores at the version they were deleted with, and an order when it moved
 * tabs. A delete keeps the view in `deleted` for `FS_TRASH_DAYS` days rather than dropping it.
 */
export async function writeUnitViews(body: unknown): Promise<UnitViewsResult> {
  const parsed = unitViewsIn.safeParse(body);
  if (!parsed.success)
    return {
      error: 'a view is an id, its version, a name, its cards and the one group or unit it is for',
    };
  const changed = parsed.data.views.map((v) => ({
    ...v,
    name: v.name.trim().slice(0, limits.text.longestName),
  }));
  if (changed.some((v) => !v.name)) return { error: 'every view needs a name' };
  if (new Set(changed.map((v) => v.id)).size !== changed.length)
    return { error: 'two views share an id' };
  if (changed.some((v) => v.cards.length > limits.dashboards.widgets))
    return { error: `${limits.dashboards.widgets} cards a view at the most` };
  const removed = parsed.data.removed ?? [];
  if (new Set(removed.map((r) => r.id)).size !== removed.length)
    return { error: 'a view is removed twice' };
  if (removed.some((r) => changed.some((v) => v.id === r.id)))
    return { error: 'a view is both changed and removed' };
  const restored = parsed.data.restored ?? [];
  if (new Set(restored.map((r) => r.id)).size !== restored.length)
    return { error: 'a view is restored twice' };
  if (restored.some((r) => changed.some((v) => v.id === r.id)))
    return { error: 'a view is both changed and restored' };
  if (restored.some((r) => removed.some((one) => one.id === r.id)))
    return { error: 'a view is both removed and restored' };
  const order = parsed.data.order;
  if (order && new Set(order).size !== order.length)
    return { error: 'the order names a view twice' };

  return await db.transaction(async () => {
    const now = new Date();
    const deletedAt = now.toISOString();
    const purgeAfter = new Date(now.getTime() + limits.trash.days * DAY_MS).toISOString();
    // The row is made if absent so it can be locked: two saves at once merge in turn rather than
    // both reading what the other has not written yet.
    await db
      .insert(setting)
      .values({ key: KEY, value: { views: [], deleted: [] }, updatedAt: now })
      .onConflictDoNothing({ target: [setting.orgId, setting.key] });
    const row = (
      await db.select(columns(setting)).from(setting).where(eq(setting.key, KEY)).for('update')
    )[0];
    const stored = storedOf(row?.value);
    let next = stored.views.map((v) => ({ ...v }));
    let deleted = stored.deleted.map((v) => ({ ...v }));
    const byId = new Map(next.map((v) => [v.id, v]));
    const deletedById = new Map(deleted.map((v) => [v.id, v]));
    for (const r of removed) {
      const have = byId.get(r.id);
      if (!have) continue;
      if (have.version !== r.version)
        return {
          conflict: `the view "${have.name}" changed since you opened it: reload and try again`,
        };
      const kept = { ...have, deletedAt, purgeAfter };
      next = next.filter((v) => v.id !== have.id);
      byId.delete(have.id);
      deleted = [kept, ...deleted.filter((v) => v.id !== have.id)];
      deletedById.set(kept.id, kept);
    }
    for (const r of restored) {
      const gone = deletedById.get(r.id);
      if (!gone)
        return {
          conflict: `the deleted view "${r.id}" is no longer there: reload and try again`,
        };
      if (gone.version !== r.version)
        return {
          conflict: `the deleted view "${gone.name}" changed since you opened it: reload and try again`,
        };
      if (byId.has(r.id))
        return {
          conflict: `the view "${gone.name}" is already back: reload and try again`,
        };
      const { deletedAt: _at, purgeAfter: _until, ...fields } = gone;
      const back: UnitView = { ...fields, version: gone.version + 1 };
      deleted = deleted.filter((v) => v.id !== r.id);
      deletedById.delete(r.id);
      next.push(back);
      byId.set(back.id, back);
    }
    for (const sent of changed) {
      const have = byId.get(sent.id);
      if (!have) {
        if (deletedById.has(sent.id))
          return {
            conflict:
              sent.version === 0
                ? `the view id "${sent.id}" was deleted: restore it or choose another id`
                : `the view "${sent.name}" was deleted since you opened it: reload and try again`,
          };
        if (sent.version !== 0)
          return {
            conflict: `the view "${sent.name}" was deleted since you opened it: reload and try again`,
          };
        const made = { ...sent, version: 1 };
        next.push(made);
        byId.set(made.id, made);
        continue;
      }
      if (sent.version !== have.version && !sameContent(sent, have))
        return {
          conflict: `the view "${have.name}" changed since you opened it: reload and try again`,
        };
      if (sameContent(sent, have)) continue;
      const bumped = { ...sent, version: have.version + 1 };
      next = next.map((v) => (v.id === have.id ? bumped : v));
      byId.set(have.id, bumped);
    }
    if (next.length > limits.dashboards.unitViews)
      return { error: `${limits.dashboards.unitViews} views at the most, over all units` };
    if (deleted.length > limits.dashboards.deletedUnitViews)
      return {
        error: `${limits.dashboards.deletedUnitViews} deleted views at the most: restore one or let the oldest be dropped`,
      };
    const saved = order ? inOrder(next, order) : next;
    await db
      .update(setting)
      .set({ value: { views: saved, deleted }, updatedAt: new Date() })
      .where(eq(setting.key, KEY));
    return { views: saved, deleted };
  });
}

/** Drops the deleted views whose days are up, answering how many went; the row is locked meanwhile. */
export async function dropDeletedUnitViews(now = new Date()): Promise<number> {
  return await db.transaction(async () => {
    const row = (
      await db.select(columns(setting)).from(setting).where(eq(setting.key, KEY)).for('update')
    )[0];
    if (!row) return 0;
    const stored = storedOf(row.value);
    const kept = stored.deleted.filter((v) => new Date(v.purgeAfter).getTime() >= now.getTime());
    const dropped = stored.deleted.length - kept.length;
    if (dropped === 0) return 0;
    await db
      .update(setting)
      .set({ value: { views: stored.views, deleted: kept }, updatedAt: new Date() })
      .where(eq(setting.key, KEY));
    return dropped;
  });
}
