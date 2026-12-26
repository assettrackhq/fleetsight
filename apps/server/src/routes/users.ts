// Who can sign in, what role each of them has, and the invitations still outstanding.
// The last owner cannot be demoted or removed here: that would lock everybody out of Settings.
import { Hono } from 'hono';
import {
  acceptInvite,
  invitedEmail,
  makeInvite,
  outstandingInvites,
  remintInvite,
  withdrawInvite,
} from '../access/invite.js';
import { ACTIONS, allowedOf, isRole } from '../access/rbac.js';
import { env } from '../config/env.js';
import type { User } from '../db/schema.js';
import { forgetPerson } from '../domain/alerts/index.js';
import {
  emailTaken,
  listPeople,
  type PersonRefusal,
  removePerson,
  updatePerson,
} from '../domain/people/index.js';
import { accountLetter, readSettings } from '../domain/settings/index.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { type Letter, sendMail } from '../infra/mail.js';
import { asPerson, audited, bodyOf, may, signedIn, textOf, type Vars } from './kit.js';

/** The console never sees a password hash or a TOTP secret, only whether there is one. */
const shown = (row: User) => ({
  id: row.id,
  email: row.email,
  name: row.name,
  role: row.role,
  twoFactor: row.totpSecret !== null,
  lastSeenAt: row.lastSeenAt,
  createdAt: row.createdAt,
});

const REFUSALS = {
  missing: ['no such person', 404],
  role: ['a role', 400],
  last_owner: ['the last owner keeps the keys: make somebody else owner first', 409],
  nothing: ['nothing to change', 400],
} as const satisfies Record<PersonRefusal, readonly [string, 400 | 404 | 409]>;

/**
 * The origin is FS_CONSOLE_URL and never the request's Host when one is set: whoever may invite
 * chooses the Host, and a letter carrying a live token must not follow it. Without the setting the
 * link is only shown to the inviter, from the address they reached us at, and no letter is sent.
 */
const originFor = (url: string) => new URL(env.consoleUrl || url).origin;

const mailInvite = async (to: string, link: string, invitedBy: string): Promise<boolean> =>
  env.consoleUrl !== '' && (await sendMail(await inviteLetter(to, link, invitedBy)));

/// The install names itself, because the address being written to has no reason to recognise ours.
const inviteLetter = async (to: string, link: string, invitedBy: string): Promise<Letter> => {
  const fleet = (await readSettings()).fleetName;
  return {
    to,
    ...(await accountLetter({
      subject: `${invitedBy} invited you to ${fleet}`,
      heading: `Join ${fleet}`,
      blocks: [
        { text: `${invitedBy} has invited you to ${fleet} on Routly.` },
        { text: 'The link works once, and expires in a week. If it has, ask for another.' },
      ],
      button: { label: 'Choose a name and a password', url: link },
    })),
  };
};

export const users = new Hono<Vars>();

users.get('/', signedIn, async (c) => {
  const rows = await listPeople();
  const names = new Map(rows.map((row) => [row.id, row.name]));
  return c.json({
    users: rows.map(shown),
    // A stored invitation has only a hash of its token, so its link cannot be shown again.
    invites: (await outstandingInvites()).map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role,
      link: null,
      invitedBy: (row.createdBy && names.get(row.createdBy)) || 'somebody since removed',
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    })),
  });
});

/** What this role may do, so a console can grey out a button instead of guessing. */
users.get('/allowed', signedIn, (c) => {
  const me = c.get('user');
  return c.json({ role: me?.role, actions: ACTIONS, allowed: me ? allowedOf(me.role) : [] });
});

users.post('/invites', may('users.write'), async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  const body = await bodyOf<{ email?: unknown; role?: unknown }>(c);
  const email = textOf(body.email).trim().toLowerCase();
  if (!email.includes('@')) return c.json({ error: 'an email address' }, 400);
  if (!isRole(body.role)) return c.json({ error: 'a role' }, 400);
  if (await emailTaken(email)) {
    return c.json({ error: 'somebody already signs in with that address' }, 409);
  }

  // Before the invitation exists: an address that is not a URL must not leave one behind.
  const origin = originFor(c.req.url);
  const { row, token } = await makeInvite({ email, role: body.role, createdBy: me.id });
  const link = `${origin}/join/${token}`;
  const delivered = await mailInvite(row.email, link, me.name);
  await audited(c, 'users.invite', row.email, { role: row.role, delivered });
  return c.json(
    {
      id: row.id,
      email: row.email,
      role: row.role,
      link,
      invitedBy: me.name,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      delivered,
    },
    201,
  );
});

/** A link cannot be shown twice, so asking again mints a new one and retires the old. */
users.post('/invites/:id/link', may('users.write'), async (c) => {
  const me = c.get('user');
  const email = await invitedEmail(c.req.param('id'));
  if (!email) return c.json({ error: 'no such invitation' }, 404);
  if (await emailTaken(email)) {
    return c.json({ error: 'somebody already signs in with that address' }, 409);
  }
  const origin = originFor(c.req.url);
  const made = await remintInvite(c.req.param('id'));
  if (!made) return c.json({ error: 'no such invitation' }, 404);
  const link = `${origin}/join/${made.token}`;
  const invitedBy = me?.name ?? '';
  const delivered = await mailInvite(made.row.email, link, invitedBy);
  await audited(c, 'users.invite.relink', made.row.email, { delivered });
  return c.json({
    id: made.row.id,
    email: made.row.email,
    role: made.row.role,
    link,
    invitedBy,
    createdAt: made.row.createdAt,
    expiresAt: made.row.expiresAt,
    delivered,
  });
});

users.delete('/invites/:id', may('users.write'), async (c) => {
  const id = c.req.param('id');
  const me = c.get('user');
  if (!(await withdrawInvite(id, { id: me?.id ?? null, name: me?.name ?? '' })))
    return c.json({ error: 'no such invitation' }, 404);
  await audited(c, 'users.invite.withdraw', id);
  return c.json({ ok: true });
});

users.patch('/:id', may('users.write'), async (c) => {
  const body = await bodyOf<{ role?: unknown; name?: unknown }>(c);
  const done = await updatePerson(c.req.param('id'), body);
  if ('refused' in done) {
    const [error, status] = REFUSALS[done.refused];
    return c.json({ error }, status);
  }
  await audited(c, 'users.update', done.person.id, { role: body.role, name: body.name });
  return c.json(shown(done.person));
});

users.delete('/:id', may('users.write'), async (c) => {
  const id = c.req.param('id');
  const me = c.get('user');
  if (me?.id === id) return c.json({ error: 'you cannot remove yourself' }, 409);
  const done = await removePerson(id, { id: me?.id ?? null, name: me?.name ?? '' });
  if (done === 'missing') return c.json({ error: 'no such person' }, 404);
  if (done === 'last_owner') return c.json({ error: 'the last owner keeps the keys' }, 409);
  await audited(c, 'users.remove', id);
  for (const key of done.revoked)
    await audited(c, 'keys.revoke', key.id, {
      name: key.name,
      owner: id,
      prefix: key.prefix,
      lastUsedAt: key.lastUsedAt,
      personRemoved: id,
    });
  for (const alertId of await forgetPerson(id))
    await audited(c, 'alerts.replace', alertId, { personRemoved: id });
  return c.json({ ok: true });
});

/**
 * The far end of an invitation link, and the only unauthenticated route here: whoever holds the
 * token chooses their own name and password, because nobody else should ever type it for them.
 */
users.post('/join', async (c) => {
  const body = await bodyOf<{ token?: unknown; name?: unknown; password?: unknown }>(c);
  const done = await acceptInvite(textOf(body.token), textOf(body.name), textOf(body.password));
  if (!done.ok) return c.json({ error: done.why }, 400);
  await asPerson(done.userId, () =>
    writeAudit({
      actorId: done.userId,
      actorName: done.name,
      action: 'users.join',
      target: done.userId,
      ip: callerIp(c),
    }),
  );
  return c.json({ ok: true }, 201);
});
