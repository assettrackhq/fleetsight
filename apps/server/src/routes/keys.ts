// Every person's API keys, for whoever may manage them: list, restrict and revoke. A key is minted by its
// owner, under /v1/auth/keys or through the device flow, never here.
// A revoked key is kept and not deleted, so the audit log's actor still has a row to name.

import { keyRestrictions } from '@routly/contract';
import { type Context, Hono } from 'hono';
import { actionsOf, listApiKeys, revokeApiKey } from '../access/apikey.js';
import { readRestrictions, restrictApiKey } from '../access/restrictions.js';
import type { ApiKey } from '../db/schema.js';
import { countriesNeedCredit } from '../infra/geoip.js';
import { audited, bodyOf, may, type Vars } from './kit.js';

/** The console never sees the digest: a key is named by its prefix and nothing else. The owner's
 *  name is there when the caller read it with the key; a key just minted or revoked by its owner
 *  is answered without it. */
export const shown = (row: ApiKey & { ownerName?: string | null }) => ({
  id: row.id,
  name: row.name,
  role: row.role,
  prefix: row.prefix,
  ownerId: row.ownerUserId,
  ownerName: row.ownerName ?? null,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
  /// What it is allowed, answered rather than stored: a key minted before keys carried a set has
  /// none, and the screen should still show what that key can do.
  actions: actionsOf(row),
  expiresAt: row.expiresAt,
  lastUsedAt: row.lastUsedAt,
  revokedAt: row.revokedAt,
  ranges: row.ranges,
  countries: row.countries,
});

export const keys = new Hono<Vars>();

/// A name is read in a list and on every audit row the key writes, so it is a label, not a note.
const KEY_NAME_MOST = 120;

/// Everybody's keys are for whoever may manage them; a person's own are under /v1/auth/keys.
keys.get('/', may('keys.write'), async (c) => {
  const owner = c.req.query('owner') || undefined;
  return c.json({
    keys: (await listApiKeys({ owner })).map(shown),
    countryAttribution: countriesNeedCredit(),
  });
});

/** The name a key is asked for, or the sentence a 400 answers with. */
export function nameOf(parsed: unknown): { name: string } | { error: string } {
  /// `null` and `3` are valid JSON, so a parse that succeeded is not yet an object to read.
  const body = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as { name?: unknown };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return { error: 'a key needs a name' };
  if (name.length > KEY_NAME_MOST)
    return { error: `a key name is at most ${KEY_NAME_MOST} characters` };
  return { name };
}

/** Replaces a live key's restrictions: any key's, or only `owner`'s when one is given. */
export async function restrict(c: Context<Vars>, id: string, owner?: string) {
  /// Loosening a restriction hands a key to callers it was kept from, which is as strong as minting.
  if (c.get('actingFor')) {
    return c.json({ error: 'a support session cannot change API keys' }, 403);
  }
  const parsed = keyRestrictions.safeParse(await bodyOf<object>(c));
  if (!parsed.success) return c.json({ error: 'ranges and countries are lists of text' }, 400);
  const asked = readRestrictions(parsed.data);
  if ('error' in asked) return c.json(asked, 400);
  const found = await restrictApiKey(id, asked, owner);
  if (!found) return c.json({ error: 'no such key' }, 404);
  const { row, before } = found;
  await audited(c, 'keys.restrict', id, {
    name: row.name,
    owner: row.ownerUserId,
    prefix: row.prefix,
    ...asked,
    before,
  });
  return c.json(shown(row));
}

keys.patch('/:id', may('keys.write'), (c) => restrict(c, c.req.param('id')));

keys.delete('/:id', may('keys.write'), async (c) => {
  const id = c.req.param('id');
  const found = await revokeApiKey(id);
  if (!found) return c.json({ error: 'no such key' }, 404);
  const { row, revoked } = found;
  if (!revoked) return c.json(shown(row));

  await audited(c, 'keys.revoke', id, {
    name: row.name,
    owner: row.ownerUserId,
    prefix: row.prefix,
    lastUsedAt: row.lastUsedAt,
  });
  return c.json(shown(row));
});
