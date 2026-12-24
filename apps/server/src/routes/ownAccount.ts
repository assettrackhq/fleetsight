// Deleting one's own account: an open session is never enough; the person proves it is theirs again.
import { accountDeletionBody } from '@routly/contract';
import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { COOKIE } from '../auth/session.js';
import { forgetPerson } from '../domain/alerts/index.js';
import { removeOwnPerson } from '../domain/people/index.js';
import { audited, bodyOf, CHANGED, reproved, signedIn, type Vars } from './kit.js';
import { provedInFull } from './proof.js';

export const ownAccount = new Hono<Vars>();

ownAccount.delete('/me', signedIn, async (c) => {
  const me = c.get('user')!;
  const raw = accountDeletionBody.safeParse(await bodyOf(c));
  if (!raw.success) return c.json({ error: 'enter your password first' }, 401);
  return reproved(
    c,
    me,
    () => provedInFull(me, raw.data.password, raw.data.code ?? ''),
    'wrong password or two-step code',
    async () => {
      // The session's proof is checked under the same owner-row lock that guards last-owner deletion.
      const removed = await removeOwnPerson(me.id, { id: me.id, name: me.name }, me);
      if (removed === 'last_owner')
        return c.json(
          { error: 'hand ownership to another person or delete the organisation first' },
          409,
        );
      if (removed === 'stale' || removed === 'missing') return c.json({ error: CHANGED }, 409);

      await audited(c, 'users.remove', me.id, { self: true });
      for (const key of removed.revoked)
        await audited(c, 'keys.revoke', key.id, {
          name: key.name,
          owner: me.id,
          prefix: key.prefix,
          lastUsedAt: key.lastUsedAt,
          personRemoved: me.id,
          self: true,
        });
      for (const alertId of await forgetPerson(me.id))
        await audited(c, 'alerts.replace', alertId, { personRemoved: me.id });
      deleteCookie(c, COOKIE, { path: '/' });
      return c.json({ ok: true });
    },
  );
});
