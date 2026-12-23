// The views of a unit's General tab, whichever units they are for, kept whole as one settings row:
// they are only ever read and written together, and their order is the order of the tabs. A save
// merges by view id so two people editing different views keep each other's work; a change over a
// view's newer version is refused.

import { isDeepStrictEqual } from 'node:util';
import { type UnitView, unitViews, unitViewsIn } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { setting } from '../../db/schema.js';

const KEY = 'unitViews';

/// A view stored before versions existed has none; reading gives it 1, and the next write keeps it.
const versioned = (view: unknown): unknown =>
  view && typeof view === 'object' && !('version' in view) ? { ...view, version: 1 } : view;

function storedOf(value: unknown): UnitView[] {
  const raw = (value as { views?: unknown } | null | undefined)?.views;
  const views = Array.isArray(raw) ? raw.map(versioned) : [];
  const parsed = unitViews.safeParse({ views });
  return parsed.success ? parsed.data.views : [];
}

/** What is stored, or no views when nothing is or what is stored no longer reads. */
export async function readUnitViews(): Promise<UnitView[]> {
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

export type UnitViewsResult = UnitView[] | { error: string } | { conflict: string };

/**
 * Applies one save: views it adds or changes by id, views it deletes at the version it read, and
 * an order when it moved tabs. The whole list is written back in the order it is now stored in.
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
  const order = parsed.data.order;
  if (order && new Set(order).size !== order.length)
    return { error: 'the order names a view twice' };

  return await db.transaction(async () => {
    // The row is made if absent so it can be locked: two saves at once merge in turn rather than
    // both reading what the other has not written yet.
    await db
      .insert(setting)
      .values({ key: KEY, value: { views: [] }, updatedAt: new Date() })
      .onConflictDoNothing({ target: [setting.orgId, setting.key] });
    const row = (
      await db.select(columns(setting)).from(setting).where(eq(setting.key, KEY)).for('update')
    )[0];
    const stored = storedOf(row?.value);
    const byId = new Map(stored.map((v) => [v.id, v]));
    for (const r of removed) {
      const have = byId.get(r.id);
      if (have && have.version !== r.version)
        return {
          conflict: `the view "${have.name}" changed since you opened it: reload and try again`,
        };
    }
    let next = stored.map((v) => ({ ...v }));
    for (const sent of changed) {
      const have = byId.get(sent.id);
      if (!have) {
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
    const gone = new Set(removed.map((r) => r.id));
    next = next.filter((v) => !gone.has(v.id));
    if (next.length > limits.dashboards.unitViews)
      return { error: `${limits.dashboards.unitViews} views at the most, over all units` };
    const saved = order ? inOrder(next, order) : next;
    await db
      .update(setting)
      .set({ value: { views: saved }, updatedAt: new Date() })
      .where(eq(setting.key, KEY));
    return saved;
  });
}
