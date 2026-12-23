// The audit log read back: paged, newest first unless asked otherwise, filtered by action
// prefixes, an actor or a kind of actor, target ids, a free-text match and a date window. Writing a row is `infra/audit.ts`.

import type { AuditActorKind, AuditSort } from '@routly/contract';
import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, type SQL, sql } from 'drizzle-orm';
import { deleteInBites } from '../../db/bites.js';
import { columns, db } from '../../db/client.js';
import { audit } from '../../db/schema.js';
import { periodOf } from './period.js';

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
  /// Days in the zone the list is asked in, `to` included; anything else means no bound.
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

const SORTED = { at: audit.at, actor: audit.actorName, action: audit.action };

/** The asked order, then time newest first and the id, so a page boundary never splits a tie. */
function order(sort: AuditSort, dir: 'asc' | 'desc') {
  const by = dir === 'asc' ? asc : desc;
  return sort === 'at'
    ? [by(audit.at), by(audit.id)]
    : [by(SORTED[sort]), desc(audit.at), desc(audit.id)];
}

export async function listAudit(filter: AuditFilter, zone: string) {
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
  const { from, to } = periodOf(filter.from, filter.to, zone);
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

export const dropAuditBefore = (cut: Date): Promise<number> =>
  deleteInBites(
    (bite) => sql`
      delete from ${audit} where ${audit.id} in (
        select id from ${audit} where ${lt(audit.at, cut)} limit ${bite}
      )`,
  );
