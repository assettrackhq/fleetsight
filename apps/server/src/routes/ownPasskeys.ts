// A person's own passkeys. Adding one asks for everything the account has, because a passkey that
// verified its user skips the second step from then on.
import { type PasskeyAdd, passkeyAdd } from '@routly/contract';
import { type Context, Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { passkeySite } from '../access/passkeySite.js';
import { addPasskey, passkeysOf, removePasskey, startPasskey } from '../access/passkeys.js';
import { COOKIE } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { readSettings } from '../domain/settings/index.js';
import { audited, bodyOf, CHANGED, reproved, signedIn, textOf, type Vars } from './kit.js';
import { proved, provedInFull } from './proof.js';

export const ownPasskeys = new Hono<Vars>();

/// What every call that makes or reads a passkey answers where there can be none.
export const NO_PASSKEYS = {
  error: 'this install cannot hold passkeys: its console needs an https address with a domain name',
};

const FULL = { error: `at most ${limits.access.passkeysMost} passkeys: remove one first` };

ownPasskeys.get('/', signedIn, async (c) =>
  c.json({ passkeys: await passkeysOf(c.get('user')!.id) }),
);

ownPasskeys.post('/start', signedIn, async (c) => {
  const me = c.get('user')!;
  const site = passkeySite();
  if (!site) return c.json(NO_PASSKEYS, 503);
  const body = await bodyOf<{ password?: unknown; code?: unknown }>(c);
  return reproved(
    c,
    me,
    () => provedInFull(me, textOf(body.password), textOf(body.code)),
    me.totpSecret === null ? 'wrong password' : 'wrong password or code',
    async () => {
      const options = await startPasskey(me, site, (await readSettings()).installName);
      return options === 'full' ? c.json(FULL, 409) : c.json(options);
    },
  );
});

ownPasskeys.post('/', signedIn, async (c) => {
  const me = c.get('user')!;
  const site = passkeySite();
  if (!site) return c.json(NO_PASSKEYS, 503);
  const body = passkeyAdd.safeParse(await bodyOf<PasskeyAdd>(c));
  if (!body.success) return c.json({ error: "a name and the browser's answer" }, 400);
  const { name } = body.data;
  const added = await addPasskey(me, site, body.data, () =>
    audited(c, 'users.passkey.add', me.id, { name }),
  );
  if (added === 'refused') {
    return c.json({ error: 'that passkey could not be added: start again' }, 400);
  }
  if (added === 'full') return c.json(FULL, 409);
  if (added === 'taken') return c.json({ error: 'that passkey is already in use' }, 409);
  if (added === 'stale') return c.json({ error: CHANGED }, 409);
  return c.json(added, 201);
});

ownPasskeys.post('/:id/remove', signedIn, async (c) => {
  const me = c.get('user')!;
  const body = await bodyOf<{ password?: unknown; code?: unknown }>(c);
  return reproved(
    c,
    me,
    () => proved(me, body),
    'type your password or a code from the app first',
    () => remove(c, c.req.param('id')),
  );
});

async function remove(c: Context<Vars>, id: string) {
  const me = c.get('user')!;
  const done = await removePasskey(me, id, getCookie(c, COOKIE), (gone) =>
    audited(c, 'users.passkey.remove', me.id, gone),
  );
  if (done === 'missing') return c.json({ error: 'no such passkey' }, 404);
  if (done === 'stale') return c.json({ error: CHANGED }, 409);
  return c.json({ ok: true });
}
