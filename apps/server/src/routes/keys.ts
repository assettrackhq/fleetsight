// The keys an owner mints for agents: list, mint, revoke. The secret is in one response only.
// A revoked key is kept and not deleted, so the audit log's actor still has a row to name.

import { Hono } from 'hono';
import {
  actionsOf,
  createApiKey,
  keyCeiling,
  listApiKeys,
  revokeApiKey,
} from '../access/apikey.js';
import type { Terms } from '../access/device.js';
import { type Action, isRole } from '../access/rbac.js';
import { limits } from '../config/limits.js';
import { DAY_MS } from '../config/time.js';
import type { ApiKey } from '../db/schema.js';
import { audited, may, signedIn, type Vars } from './kit.js';

/** The console never sees the digest: a key is named by its prefix and nothing else. */
export const shown = (row: ApiKey) => ({
  id: row.id,
  name: row.name,
  role: row.role,
  prefix: row.prefix,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
  /// What it is allowed, answered rather than stored: a key minted before keys carried a set has
  /// none, and the screen should still show what that key can do.
  actions: actionsOf(row),
  expiresAt: row.expiresAt,
  lastUsedAt: row.lastUsedAt,
  revokedAt: row.revokedAt,
});

export const keys = new Hono<Vars>();

/// Anyone signed in may look: the screen is in Settings and the buttons on it are what needs the
/// right, not the list of prefixes.
keys.get('/', signedIn, async (c) => c.json({ keys: (await listApiKeys()).map(shown) }));

/**
 * The name, role, actions and term a key is asked for, or the sentence a 400 answers with. The
 * ceiling for the role is both the default and the limit: an action outside it is refused rather
 * than dropped, so nobody is handed a key narrower than the one they asked for.
 */
export function termsOf(parsed: unknown): Terms | { error: string } {
  /// `null` and `3` are valid JSON, so a parse that succeeded is not yet an object to read.
  const body = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<
    string,
    unknown
  >;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return { error: 'a key needs a name' };
  if (body.role !== undefined && !isRole(body.role)) return { error: 'no such role' };
  const role = isRole(body.role) ? body.role : 'viewer';

  const ceiling = keyCeiling(role);
  let actions = ceiling;
  if (body.actions !== undefined) {
    if (!Array.isArray(body.actions)) return { error: 'actions must be a list' };
    const asked = body.actions as Action[];
    const outside = asked.filter((action) => !ceiling.includes(action));
    if (outside.length > 0) return { error: `a ${role} key may not carry ${outside.join(', ')}` };
    if (asked.length === 0) return { error: 'a key needs at least one action' };
    actions = ceiling.filter((action) => asked.includes(action));
  }

  const days =
    typeof body.expiresInDays === 'number' ? body.expiresInDays : limits.access.keyLife / DAY_MS;
  const most = limits.access.keyLifeMost / DAY_MS;
  if (!Number.isFinite(days) || days < 1 || days > most) {
    return { error: `a key lives from 1 to ${most} days` };
  }
  return { name, role, actions, expiresAt: new Date(Date.now() + days * DAY_MS) };
}

keys.post('/', may('keys.write'), async (c) => {
  const terms = termsOf(await c.req.json().catch(() => null));
  if ('error' in terms) return c.json(terms, 400);
  const { name, role, actions, expiresAt } = terms;

  const me = c.get('user');
  const { row, token } = await createApiKey({
    name,
    role,
    createdBy: me?.name ?? '',
    ownerUserId: me?.id ?? null,
    actions,
    expiresAt,
  });

  /// The prefix, never the token: the audit log is read on a screen, and a key on that screen is
  /// a password nobody meant to hand out.
  await audited(c, 'keys.mint', row.id, {
    name,
    role,
    prefix: row.prefix,
    actions,
    expiresAt: expiresAt.toISOString(),
  });

  /// The one time the token exists outside the holder's hands. Nothing stores it, so a person who
  /// loses it mints another.
  return c.json({ ...shown(row), secret: token }, 201);
});

keys.delete('/:id', may('keys.write'), async (c) => {
  const id = c.req.param('id');
  const found = await revokeApiKey(id);
  if (!found) return c.json({ error: 'no such key' }, 404);
  const { row, revoked } = found;
  if (!revoked) return c.json(shown(row));

  await audited(c, 'keys.revoke', id, {
    name: row.name,
    prefix: row.prefix,
    lastUsedAt: row.lastUsedAt,
  });
  return c.json(shown(row));
});
