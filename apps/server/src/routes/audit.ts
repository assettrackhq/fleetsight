// The audit log as the console's Audit page reads it: paged, sorted, filtered by action
// prefixes, an actor or a kind of actor, target ids, a free-text match and a date window. Owners only.

import { AUDIT_ACTOR_KINDS, AUDIT_SORTS } from '@fleetsight-core/contract';
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { listAudit } from '../domain/settings/index.js';
import { may, type Vars } from './kit.js';

/// A query number that is a whole number, or the fallback: `1.5`, `1e30` and `Infinity` are not pages.
const wholeNumber = (raw: string | undefined, fallback: number): number => {
  const n = Number(raw);
  return raw && Number.isSafeInteger(n) && n !== 0 ? n : fallback;
};

export const auditLog = new Hono<Vars>();

auditLog.get('/', may('audit.read'), async (c) => {
  const pageSize = Math.min(
    limits.pages.audit.most,
    Math.max(1, wholeNumber(c.req.query('pageSize'), limits.pages.audit.size)),
  );
  /// Capped where the row offset stops being an exact integer, so no page number reaches the query
  /// as a value the database cannot take.
  const page = Math.min(
    Math.max(1, wholeNumber(c.req.query('page'), 1)),
    Math.floor(Number.MAX_SAFE_INTEGER / pageSize),
  );
  const { rows, total } = await listAudit({
    q: (c.req.query('q') ?? '').trim(),
    action: c.req.query('action') ?? '',
    actor: c.req.query('actor') || undefined,
    kind: AUDIT_ACTOR_KINDS.find((k) => k === c.req.query('kind')),
    target: c.req.query('target') || undefined,
    sort: AUDIT_SORTS.find((s) => s === c.req.query('sort')),
    dir: c.req.query('dir') === 'asc' ? 'asc' : 'desc',
    from: c.req.query('from'),
    to: c.req.query('to'),
    page,
    pageSize,
  });

  return c.json({
    entries: rows.map((row) => {
      const detail = (row.detail ?? {}) as Record<string, unknown>;
      return {
        id: row.id,
        at: row.at.toISOString(),
        actor: row.actorName || 'someone not signed in',
        actorKind: AUDIT_ACTOR_KINDS.find((k) => k === row.actorKind) ?? 'person',
        action: row.action,
        target: row.target || null,
        detail: Object.keys(detail).length ? JSON.stringify(detail) : null,
      };
    }),
    total,
    page,
    pageSize,
  });
});
