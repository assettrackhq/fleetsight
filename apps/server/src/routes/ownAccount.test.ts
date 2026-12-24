// Deleting one's own account is a fresh-proof operation: the open cookie alone is not enough.
// Once it succeeds, neither that cookie nor a previously minted personal key resolves again.

import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { audit, apiKey, session, user } = await import('../db/schema.js');
const { createApiKey, readApiKey } = await import('../access/apikey.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { base32Decode, newTotpSecret } = await import('../infra/totp.js');

const app = buildApp(deps());
const PASSWORD = 'a password long enough';
const passwordHash = await hashPassword(PASSWORD);
let serial = 0;

const post = (path: string, body: unknown, cookie = '') =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

async function signIn(email: string) {
  const res = await post('/v1/auth/sign-in', { email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`sign-in: ${res.status}`);
  const cookie = res.headers.get('set-cookie');
  if (!cookie) throw new Error('sign-in did not create a session');
  return cookie;
}

async function person(totp = false) {
  serial += 1;
  const id = `delete-self-${serial}`;
  const email = `${id}@example.com`;
  await db.insert(user).values({ id, email, name: id, role: 'viewer', passwordHash });
  const cookie = await signIn(email);
  const other = await signIn(email);
  let secret: string | null = null;
  if (totp) {
    secret = newTotpSecret();
    await db.update(user).set({ totpSecret: secret }).where(eq(user.id, id));
  }
  const key = await createApiKey({ name: id, owner: { id, name: id, role: 'viewer' } });
  return { id, email, cookie, other, key, secret };
}

function deleteAccount(cookie: string, body: unknown) {
  return app.request('/v1/auth/me', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}

const me = (cookie: string) => app.request('/v1/auth/me', { headers: { cookie } });

function keyCall(token: string) {
  return readApiKey(token);
}

function totpAt(secret: string): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

it('refuses a wrong password and a missing second factor without removing anything', async () => {
  const who = await person();
  expect((await deleteAccount('', { password: PASSWORD })).status).toBe(401);
  expect((await deleteAccount(who.cookie, { password: 'wrong' })).status).toBe(401);
  expect((await me(who.cookie)).status).toBe(200);
  expect((await deleteAccount(who.cookie, {})).status).toBe(401);
  expect((await deleteAccount(who.cookie, { password: PASSWORD })).status).toBe(200);

  const secured = await person(true);
  expect((await deleteAccount(secured.cookie, { password: PASSWORD })).status).toBe(401);
  expect(await db.select().from(user).where(eq(user.id, secured.id))).toHaveLength(1);
  expect((await me(secured.cookie)).status).toBe(200);
});

it('deletes the account with two-factor proof and ends every session and personal key', async () => {
  const who = await person(true);
  expect(await keyCall(who.key.token)).toMatchObject({ key: { id: who.key.row.id } });
  const res = await deleteAccount(who.cookie, {
    password: PASSWORD,
    code: totpAt(who.secret!),
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  expect(await db.select().from(user).where(eq(user.id, who.id))).toEqual([]);
  expect(await db.select().from(session).where(eq(session.userId, who.id))).toEqual([]);
  expect((await post('/v1/auth/sign-in', { email: who.email, password: PASSWORD })).status).toBe(
    401,
  );
  expect((await me(who.cookie)).status).toBe(401);
  expect((await me(who.other)).status).toBe(401);
  expect(await keyCall(who.key.token)).toMatchObject({
    unresolved: 'revoked',
    dead: { id: who.key.row.id, ownerId: null },
  });
  expect(
    (await db.select().from(apiKey).where(eq(apiKey.id, who.key.row.id)))[0]?.revokedAt,
  ).not.toBeNull();
  const rows = await db.select().from(audit).where(eq(audit.target, who.id));
  expect(rows.map((row) => row.action)).toContain('users.remove');
  expect(rows.find((row) => row.action === 'users.remove')?.detail).toEqual({ self: true });
  const revocations = await db.select().from(audit).where(eq(audit.target, who.key.row.id));
  expect(revocations.map((row) => row.action)).toContain('keys.revoke');
});

it('accepts the full length of a password the account already uses', async () => {
  const id = 'delete-long-password';
  const email = `${id}@example.com`;
  const password = 'p'.repeat(1201);
  await db
    .insert(user)
    .values({ id, email, name: id, role: 'viewer', passwordHash: await hashPassword(password) });
  const signedIn = await post('/v1/auth/sign-in', { email, password });
  expect(signedIn.status).toBe(200);
  const cookie = signedIn.headers.get('set-cookie');
  expect(cookie).toBeTruthy();
  const res = await deleteAccount(cookie!, { password });
  expect(res.status).toBe(200);
  expect(await db.select().from(user).where(eq(user.id, id))).toEqual([]);
});

it('explains why the last owner cannot leave', async () => {
  const id = 'delete-last-owner';
  await db.insert(user).values({
    id,
    email: `${id}@example.com`,
    name: 'Only owner',
    role: 'owner',
    passwordHash,
  });
  const cookie = await signIn(`${id}@example.com`);
  const res = await deleteAccount(cookie, { password: PASSWORD });
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({
    error: 'hand ownership to another person or delete the organisation first',
  });
  expect((await me(cookie)).status).toBe(200);
  expect(
    (await post('/v1/auth/sign-in', { email: `${id}@example.com`, password: PASSWORD })).status,
  ).toBe(200);
});
