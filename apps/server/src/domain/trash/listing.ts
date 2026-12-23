// The trash list and one item's lookup: what the console pages through and a route checks before
// restoring or dropping a row.
import { and, count, desc, eq, ilike, inArray } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { trash } from '../../db/schema.js';
import { type TrashItem, toItem } from './trash.js';

export async function trashItemOf(trashId: string): Promise<TrashItem | null> {
  const [found] = await db.select().from(trash).where(eq(trash.id, trashId));
  return found ? toItem(found) : null;
}

export interface TrashFilter {
  /// The kinds the caller may see; every kind otherwise. An empty list sees nothing, not everything.
  kinds?: string[];
  /// Free text the label holds, case ignored.
  q?: string;
  /// 1-based; anything unreadable means the first page.
  page?: number;
  /// Capped at the install's page limit, whatever the caller asks for.
  pageSize?: number;
}

export interface TrashPage {
  items: TrashItem[];
  /// Every item that matches the filter, not only the page's.
  total: number;
}

export async function trashPage(filter: TrashFilter = {}): Promise<TrashPage> {
  if (filter.kinds?.length === 0) return { items: [], total: 0 };
  const page = Math.max(1, Math.trunc(filter.page ?? 1) || 1);
  const asked =
    Math.trunc(filter.pageSize ?? limits.pages.listing.size) || limits.pages.listing.size;
  const pageSize = Math.min(limits.pages.listing.most, Math.max(1, asked));
  const q = (filter.q ?? '').replace(/[%_]/g, '').trim();
  const narrow = [
    filter.kinds ? inArray(trash.kind, filter.kinds) : undefined,
    q ? ilike(trash.label, `%${q}%`) : undefined,
  ].filter((part) => part !== undefined);
  const clause = narrow.length > 0 ? and(...narrow) : undefined;
  const total = (await db.select({ n: count() }).from(trash).where(clause))[0]?.n ?? 0;
  const rows = await db
    .select()
    .from(trash)
    .where(clause)
    .orderBy(desc(trash.deletedAt), desc(trash.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items: rows.map(toItem), total };
}
