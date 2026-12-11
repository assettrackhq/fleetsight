// The audit log read back: paged, newest first unless asked otherwise, filtered by action
// prefixes, an actor or a kind of actor, target ids, a free-text match and a date window. Writing a row is `infra/audit.ts`.

import type { AuditActorKind, AuditSort } from '@fleetsight-core/contract';
import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, type SQL } from 'drizzle-orm';
import { changed, columns, db } from '../../db/client.js';
import { audit } from '../../db/schema.js';
import { dayOf, daySpan } from '../../reports/day.js';
import { installZone } from './settings.js';

export interface AuditFilter {
  /// Comma-separated prefixes, any of which may match.
  action: string;
  q: string;
  /// The actor's name exactly as the row keeps it.
  actor?: string;
  kind?: AuditActorKind;
  /// Comma-separated ids, any of which may match exactly.
  target?: string;
  sort?: AuditSort;
  dir?: 'asc' | 'desc';
  /// Days in the install's zone, `to` included; anything else means no bound.
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

/// The first and last millisecond of years 0001 and 9999: well inside what a timestamp column holds,
/// and past anything an audit row was written at.
const FIRST_STORED = -62_135_596_800_000;
const LAST_STORED = 253_402_300_799_999;

const SORTED = { at: audit.at, actor: audit.actorName, action: audit.action };

/** The asked order, then time newest first and the id, so a page boundary never splits a tie. */
function order(sort: AuditSort, dir: 'asc' | 'desc') {
  const by = dir === 'asc' ? asc : desc;
  return sort === 'at'
    ? [by(audit.at), by(audit.id)]
    : [by(SORTED[sort]), desc(audit.at), desc(audit.id)];
}

export async function listAudit(filter: AuditFilter) {
  const where: SQL[] = [];
  // `auth` matches auth.sign-in and friends; `media.share` matches its revoke too.
  const prefixes = filter.action
    .split(',')
    .map((p) => p.trim().replace(/[%_]/g, ''))
    .filter(Boolean);
  const anyAction = or(...prefixes.map((p) => ilike(audit.action, `${p}%`)));
  if (anyAction) where.push(anyAction);
  if (filter.actor) where.push(eq(audit.actorName, filter.actor));
  if (filter.kind) where.push(eq(audit.actorKind, filter.kind));
  const targets = (filter.target ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (targets.length) where.push(inArray(audit.target, targets));
  if (filter.q) {
    const text = `%${filter.q.replace(/[%_]/g, '')}%`;
    const any = or(
      ilike(audit.actorName, text),
      ilike(audit.action, text),
      ilike(audit.target, text),
    );
    if (any) where.push(any);
  }
  const zone = await installZone();
  // A bare day is the whole of it in the install's zone; a full timestamp is the instant it names.
  const bound = (raw: string | undefined, end: boolean): Date | null => {
    if (!raw) return null;
    const day = dayOf(raw);
    if (day) {
      const span = daySpan(day.day, zone);
      return new Date(end ? span.end : span.start);
    }
    // The end is exclusive: an instant's end is the millisecond after it. A bound that is not a date
    // is no bound, and one past the years Postgres stores is held to the edge of them.
    const ms = Date.parse(raw) + (end ? 1 : 0);
    return Number.isNaN(ms) ? null : new Date(Math.min(Math.max(ms, FIRST_STORED), LAST_STORED));
  };
  const from = bound(filter.from, false);
  const to = bound(filter.to, true);
  if (from) where.push(gte(audit.at, from));
  if (to) where.push(lt(audit.at, to));
  const clause = where.length ? and(...where) : undefined;

  const total = (await db.select({ n: count() }).from(audit).where(clause))[0]?.n ?? 0;
  const rows = await db
    .select(columns(audit))
    .from(audit)
    .where(clause)
    .orderBy(...order(filter.sort ?? 'at', filter.dir ?? 'desc'))
    .limit(filter.pageSize)
    .offset((filter.page - 1) * filter.pageSize);
  return { rows, total };
}

export const dropAuditBefore = async (cut: Date): Promise<number> =>
  changed(await db.delete(audit).where(lt(audit.at, cut)));
