// The visits route's query: one page, and an inclusive local-day window in the reader's zone.
import type { Query } from '@/api/schema';
import { dayWindow } from '@/lib/format';

export type VisitsQuery = Partial<Record<keyof Query<'/v1/zones/{id}/visits', 'get'>, string>>;

export interface VisitFilters {
  page: number;
  pageSize: number;
  /** A local `YYYY-MM-DD` day, or null for every day the install keeps. */
  day: string | null;
  /** The reader's IANA zone; undefined follows the phone. */
  zone?: string;
  q: string;
}

/**
 * A local day becomes the inclusive instant pair the route takes, so a 23- or 25-hour clock-change
 * day still covers exactly its own calendar day. A later page keeps the same filters.
 */
export function visitQuery({ page, pageSize, day, zone, q }: VisitFilters): VisitsQuery {
  const query: VisitsQuery = { page: String(page), pageSize: String(pageSize) };
  if (day !== null) {
    const window = dayWindow(day, zone);
    query.from = window.from;
    query.to = window.to;
  }
  const search = q.trim();
  if (search) query.q = search;
  return query;
}
