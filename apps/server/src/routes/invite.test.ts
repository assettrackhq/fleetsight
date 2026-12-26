// An invitation's link points at the configured console whatever Host the request named: a person
// who may invite chooses the Host, and a letter carrying a live token must not follow it. Accepting
// one is a write by nobody signed in, and leaves its audit row all the same.
import { Hono } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Letter } from '../infra/mail.js';
import type { Vars } from './kit.js';

process.env.FS_CONSOLE_URL = 'https://fleet.example.com';

const mail = vi.hoisted(() => ({ sent: [] as Letter[] }));
vi.mock('../infra/mail.js', () => ({
  mailConfigured: () => true,
  sendMail: async (letter: Letter) => {
    mail.sent.push(letter);
    return true;
  },
}));

const { db } = await import('../db/client.js');
const { eq } = await import('drizzle-orm');
const { acrossOrgs } = await import('../db/org.js');
const { audit, invite: invitation, organization, user } = await import('../db/schema.js');
const { env } = await import('../config/env.js');
const { users } = await import('./users.js');

const owner = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga',
  role: 'owner' as const,
  passwordHash: 'x',
};
await db.insert(user).values(owner);

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', { ...owner, totpSecret: null } as never);
  await next();
});
app.route('/users', users);

const invite = (email: string, host: string) =>
  app.request(`http://${host}/users/invites`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', host },
    body: JSON.stringify({ email, role: 'viewer' }),
  });

beforeEach(() => {
  mail.sent.length = 0;
  (env as { consoleUrl: string }).consoleUrl = 'https://fleet.example.com';
});

it('links an invitation, in the answer and in the letter, to the configured console', async () => {
  const res = await invite('new@example.com', 'evil.example.net');
  expect(res.status).toBe(201);
  const made = (await res.json()) as { id: string; link: string };
  expect(made.link).toMatch(/^https:\/\/fleet\.example\.com\/join\/[\w-]+$/);
  expect(mail.sent[0]?.text).toContain(made.link);
  const [before] = await db.select().from(invitation).where(eq(invitation.id, made.id));

  mail.sent.length = 0;
  const again = await app.request(`http://evil.example.net/users/invites/${made.id}/link`, {
    method: 'POST',
    headers: { host: 'evil.example.net' },
  });
  const relinked = (await again.json()) as { link: string };
  expect(relinked.link).toMatch(/^https:\/\/fleet\.example\.com\/join\//);
  expect(relinked.link).not.toBe(made.link);
  const [after] = await db.select().from(invitation).where(eq(invitation.id, made.id));
  expect(after?.tokenHash).not.toBe(before?.tokenHash);
  expect(after && before && after.expiresAt > before.expiresAt).toBe(true);
  expect(mail.sent[0]?.text).toContain(relinked.link);
  expect(mail.sent[0]?.text).not.toContain('evil.example.net');
});

it('without a configured console shows the link to the inviter and mails nothing', async () => {
  (env as { consoleUrl: string }).consoleUrl = '';
  const res = await invite('other@example.com', 'console.internal:5181');
  const made = (await res.json()) as { link: string; delivered: boolean };
  expect(made.link).toMatch(/^http:\/\/console\.internal:5181\/join\//);
  expect(made.delivered).toBe(false);
  expect(mail.sent).toHaveLength(0);
});

it('leaves no invitation behind when the configured console address is not a URL', async () => {
  const { outstandingInvites } = await import('../access/invite.js');
  const before = (await outstandingInvites()).length;
  (env as { consoleUrl: string }).consoleUrl = 'fleet.example.com';
  const res = await invite('orphan@example.com', 'fleet.example.com');
  expect(res.status).toBe(500);
  expect((await outstandingInvites()).length).toBe(before);
});

it('writes an audit row for the person an invitation makes', async () => {
  const made = (await (await invite('new@example.com', 'fleet.example.com')).json()) as {
    link: string;
  };
  const token = made.link.split('/join/')[1];
  const res = await app.request('/users/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, name: 'Nina', password: 'a long enough password' }),
  });
  expect(res.status).toBe(201);
  const joined = (await db.select().from(user).where(eq(user.email, 'new@example.com')))[0];
  const rows = await db.select().from(audit).where(eq(audit.action, 'users.join'));
  expect(rows).toEqual([
    expect.objectContaining({ actorId: joined?.id, actorName: 'Nina', target: joined?.id }),
  ]);
});

it('makes no invitation for the address of a person whose organisation is deleted', async () => {
  await acrossOrgs(async () => {
    await db.insert(organization).values({ id: 'org-gone', name: 'Gone', deletedAt: new Date() });
    await db
      .insert(user)
      .values({ ...owner, orgId: 'org-gone', id: 'u-gone', email: 'gone@example.com' });
  });
  const res = await invite('gone@example.com', 'fleet.example.com');
  expect(res.status).toBe(409);
  expect(
    await db.select().from(invitation).where(eq(invitation.email, 'gone@example.com')),
  ).toEqual([]);
  expect(mail.sent).toEqual([]);
});

it('relinks no invitation whose address has since joined, preserving its token and expiry', async () => {
  const first = (await (await invite('relink-taken@example.com', 'fleet.example.com')).json()) as {
    link: string;
  };
  const second = (await (await invite('relink-taken@example.com', 'fleet.example.com')).json()) as {
    id: string;
  };
  const accepted = await app.request('/users/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token: first.link.split('/join/')[1],
      name: 'Nina',
      password: 'a long enough password',
    }),
  });
  expect(accepted.status).toBe(201);
  const [before] = await db.select().from(invitation).where(eq(invitation.id, second.id));
  mail.sent.length = 0;

  const { buildApp } = await import('../app.js');
  const { hashPassword } = await import('../auth/password.js');
  const { deps } = await import('../ports/index.js');
  await db.update(user).set({ passwordHash: await hashPassword('a long enough password') });
  const realApp = buildApp(deps());
  const signedIn = await realApp.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: owner.email, password: 'a long enough password' }),
  });
  const cookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? '';
  expect(cookie).not.toBe('');
  const res = await realApp.request(`/v1/users/invites/${second.id}/link`, {
    method: 'POST',
    headers: { cookie },
  });

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'somebody already signs in with that address' });
  const [after] = await db.select().from(invitation).where(eq(invitation.id, second.id));
  expect(after?.tokenHash).toBe(before?.tokenHash);
  expect(after?.expiresAt).toEqual(before?.expiresAt);
  expect(mail.sent).toEqual([]);
});
