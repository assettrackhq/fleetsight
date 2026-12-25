// The audit log as the console's Audit page reads it: paged, sorted, filtered by action
// prefixes, an actor or a kind of actor, target ids, a free-text match and a date window. Owners only.

import { AUDIT_ACTOR_KINDS, AUDIT_SORTS } from '@routly/contract';
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { resolveDriverMessageHistory } from '../domain/drivers/index.js';
import { listAudit } from '../domain/settings/index.js';
import { may, pageOf, type Vars } from './kit.js';
import { readerZone } from './readerZone.js';

export const auditLog = new Hono<Vars>();

auditLog.get('/', may('audit.read'), async (c) => {
  const { page, pageSize } = pageOf(c, limits.pages.audit);
  const filter = {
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
  } as const;
  const { rows, total } = await listAudit(filter, await readerZone(c));

  const resolved = await resolveDriverMessageHistory(rows);

  return c.json({
    entries: resolved.map((row) => {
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
