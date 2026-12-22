// The views of a unit's General tab, whichever units they are for, kept whole as one settings row:
// they are only ever read and written together, and their order is the order of the tabs.
import { type UnitView, unitViews } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { setting } from '../../db/schema.js';

const KEY = 'unitViews';

/** What is stored, or no views when nothing is or what is stored no longer reads. */
export async function readUnitViews(): Promise<UnitView[]> {
  const row = (await db.select(columns(setting)).from(setting).where(eq(setting.key, KEY)))[0];
  const parsed = unitViews.safeParse(row?.value);
  return parsed.success ? parsed.data.views : [];
}

/** The views a request sends, checked whole, then kept in place of the ones before. */
export async function writeUnitViews(body: unknown): Promise<UnitView[] | { error: string }> {
  const parsed = unitViews.safeParse(body);
  if (!parsed.success)
    return { error: 'a view is an id, a name, its cards and the one group or unit it is for' };
  const views = parsed.data.views.map((v) => ({
    ...v,
    name: v.name.trim().slice(0, limits.text.longestName),
  }));
  if (views.length > limits.dashboards.unitViews)
    return { error: `${limits.dashboards.unitViews} views at the most, over all units` };
  if (views.some((v) => !v.name)) return { error: 'every view needs a name' };
  if (new Set(views.map((v) => v.id)).size !== views.length)
    return { error: 'two views share an id' };
  if (views.some((v) => v.cards.length > limits.dashboards.widgets))
    return { error: `${limits.dashboards.widgets} cards a view at the most` };
  const value = { views };
  await db
    .insert(setting)
    .values({ key: KEY, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [setting.orgId, setting.key],
      set: { value, updatedAt: new Date() },
    });
  return views;
}
