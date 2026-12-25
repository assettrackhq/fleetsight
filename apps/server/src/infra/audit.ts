// One row for each thing somebody may have to answer for later: a clip shared, a link
// opened by a stranger, a file pulled off a card. Written beside the action, never instead of it.

import { isIP } from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { AuditActorKind } from '@routly/contract';
import { and, eq, gte, isNull } from 'drizzle-orm';
import type { Context } from 'hono';
import { limits } from '../config/limits.js';
import { type Db, db, type Tx } from '../db/client.js';
import { audit } from '../db/schema.js';
import { newId } from './id.js';

export interface Deed {
  /// Null when nobody was signed in, which is exactly the row worth keeping: a share link is
  /// opened by somebody this install has never heard of.
  actorId?: string | null;
  actorName?: string;
  /// A person when there is an actor id and nobody when there is not, unless said otherwise.
  actorKind?: AuditActorKind;
  action: string;
  target?: string;
  detail?: Record<string, unknown>;
  ip?: string;
}

/**
 * Throws when the row cannot be written, so a deed is never left looking unrecorded. Called inside
 * the deed's own transaction, a failure undoes the deed too; called after it, the caller answers
 * with an error instead of a success the log knows nothing about.
 */
export type Store = Db | Tx;

export async function writeAudit(deed: Deed, store: Store = db): Promise<void> {
  await store.insert(audit).values({
    id: newId(),
    at: new Date(),
    actorId: deed.actorId ?? null,
    actorName: deed.actorName ?? '',
    actorKind: deed.actorKind ?? (deed.actorId ? 'person' : 'public'),
    action: deed.action,
    target: deed.target ?? '',
    detail: deed.detail ?? {},
    ip: deed.ip ?? '',
  });
}

/**
 * A look rather than a deed: written once per actor, action and target within
 * `FS_AUDIT_VIEW_MINUTES`, so a player's range requests and a card's camera files are one row.
 */
// note: two requests racing inside the same millisecond can both write; a unique key on a time
// bucket would stop that, and is worth it only if the doubles are ever seen.
export async function writeView(deed: Deed): Promise<void> {
  const since = new Date(Date.now() - limits.audit.viewMinutes);
  const who = deed.actorId ? eq(audit.actorId, deed.actorId) : isNull(audit.actorId);
  const seen = await db
    .select({ id: audit.id })
    .from(audit)
    .where(
      and(
        eq(audit.target, deed.target ?? ''),
        eq(audit.action, deed.action),
        who,
        eq(audit.actorName, deed.actorName ?? ''),
        gte(audit.at, since),
      ),
    )
    .limit(1);
  if (!seen.length) await writeAudit(deed);
}

/// An IPv4 address that reached a dual-stack socket, as the IPv4 address it is.
const unmapped = (ip: string) => ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');

/// The caller's address as far as it can be trusted, for the rate limit and the audit row. The
/// first X-Forwarded-For entry is whatever the client wrote, and a proxy appends rather than
/// replaces, so only the entry the N-th trusted proxy appended counts; with none, the socket's peer.
export function callerIp(c: Context): string {
  const hops = limits.edge.trustedProxies;
  if (hops > 0) {
    const chain = (c.req.header('x-forwarded-for') ?? '').split(',').map((e) => e.trim());
    return chain.length >= hops ? unmapped(chain[chain.length - hops] ?? '') : '';
  }
  let peer = '';
  try {
    peer = getConnInfo(c).remote.address ?? '';
  } catch {
    /// app.request() in a test has no Node socket behind it, and so no address.
  }
  return unmapped(peer);
}

/// The same, or empty when what the proxy wrote is not an address.
export function callerAddress(c: Context): string {
  const ip = callerIp(c);
  return isIP(ip) ? ip : '';
}
