// A person's own API keys, under their account: list, mint, restrict, revoke. Each key acts as the person who
// minted it, and nobody reaches another person's here: a key that is not the caller's answers 404.
import { Hono } from 'hono';
import { createApiKey, listApiKeys, revokeApiKey } from '../access/apikey.js';
import { limits } from '../config/limits.js';
import { countriesNeedCredit } from '../infra/geoip.js';
import { nameOf, restrict, shown } from './keys.js';
import { audited, signedIn, type Vars } from './kit.js';

export const ownKeys = new Hono<Vars>();

ownKeys.get('/', signedIn, async (c) => {
  const me = c.get('user')!;
  return c.json({
    keys: (await listApiKeys({ owner: me.id, live: true })).map(shown),
    countryAttribution: countriesNeedCredit(),
  });
});

ownKeys.post('/', signedIn, async (c) => {
  /// A key made in a session opened for someone else would outlive the session and act as that
  /// person, which is more than the session was ever handed.
  if (c.get('actingFor')) {
    return c.json({ error: 'a support session cannot create API keys' }, 403);
  }
  const asked = nameOf(await c.req.json().catch(() => null));
  if ('error' in asked) return c.json(asked, 400);
  const me = c.get('user')!;
  const live = await listApiKeys({ owner: me.id, live: true });
  if (live.length >= limits.access.keysMost) {
    return c.json({ error: `at most ${limits.access.keysMost} API keys: revoke one first` }, 400);
  }
  const { row, token } = await createApiKey({ name: asked.name, owner: me });
  /// The prefix, never the token: the audit log is read on a screen, and a key on that screen is
  /// a password nobody meant to hand out.
  await audited(c, 'keys.mint', row.id, {
    name: row.name,
    owner: me.id,
    role: row.role,
    prefix: row.prefix,
  });
  /// The one time the token exists outside the holder's hands. Nothing stores it, so a person who
  /// loses it mints another.
  return c.json({ ...shown(row), secret: token }, 201);
});

ownKeys.patch('/:id', signedIn, (c) => restrict(c, c.req.param('id'), c.get('user')!.id));

ownKeys.delete('/:id', signedIn, async (c) => {
  const id = c.req.param('id');
  const found = await revokeApiKey(id, c.get('user')!.id);
  if (!found) return c.json({ error: 'no such key' }, 404);
  const { row, revoked } = found;
  if (revoked) {
    await audited(c, 'keys.revoke', id, {
      name: row.name,
      owner: row.ownerUserId,
      prefix: row.prefix,
      lastUsedAt: row.lastUsedAt,
    });
  }
  return c.json(shown(row));
});
