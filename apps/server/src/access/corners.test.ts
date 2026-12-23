// Races and replays: two requests that each pass a check before either acts on it.
import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { invite, user } = await import('../db/schema.js');
const { acceptInvite, makeInvite } = await import('./invite.js');
const { makeReset, useReset } = await import('./reset.js');
const { spendAuthenticatorCode } = await import('./twofactor.js');
const { listPeople, removePerson, updatePerson } = await import('../domain/people/index.js');
const { base32Decode } = await import('../infra/totp.js');

const person = async (id: string, role: 'owner' | 'viewer', extra: Record<string, unknown> = {}) =>
  (
    await db
      .insert(user)
      .values({
        id,
        email: `${id}@example.com`,
        name: id,
        role,
        passwordHash: 'x',
        ...extra,
      })
      .returning()
  )[0]!;

const PASSWORD = 'a password long enough';

it('keeps one owner when two owners demote each other at once', async () => {
  await person('race-a', 'owner');
  await person('race-b', 'owner');
  const owners = async () => (await listPeople()).filter((one) => one.role === 'owner');
  const before = (await owners()).length;
  expect(before).toBeGreaterThanOrEqual(2);
  /// Everyone but two of them steps down first, so the pair is all that is left.
  for (const one of await owners()) {
    if (one.id !== 'race-a' && one.id !== 'race-b') await updatePerson(one.id, { role: 'viewer' });
  }
  const answers = await Promise.all([
    updatePerson('race-a', { role: 'viewer' }),
    updatePerson('race-b', { role: 'viewer' }),
  ]);
  expect(answers.filter((one) => 'refused' in one && one.refused === 'last_owner')).toHaveLength(1);
  expect(await owners()).toHaveLength(1);
});

it('keeps one owner when two owners remove each other at once', async () => {
  await person('rm-a', 'owner');
  await person('rm-b', 'owner');
  for (const one of (await listPeople()).filter((p) => p.role === 'owner')) {
    if (one.id !== 'rm-a' && one.id !== 'rm-b') await updatePerson(one.id, { role: 'viewer' });
  }
  const answers = await Promise.all([removePerson('rm-a'), removePerson('rm-b')]);
  expect(answers.map((one) => (typeof one === 'string' ? one : 'removed')).sort()).toEqual([
    'last_owner',
    'removed',
  ]);
  expect((await listPeople()).filter((one) => one.role === 'owner')).toHaveLength(1);
});

it('accepts an invitation once when it is submitted twice at the same moment', async () => {
  const me = await person('inviter-1', 'owner');
  const { token } = await makeInvite({
    email: 'twice@example.com',
    role: 'viewer',
    createdBy: me.id,
  });
  const answers = await Promise.all([
    acceptInvite(token, 'First', PASSWORD),
    acceptInvite(token, 'Second', PASSWORD),
  ]);
  expect(answers.filter((one) => one.ok)).toHaveLength(1);
  expect(answers.find((one) => !one.ok)).toMatchObject({
    why: expect.stringContaining('used already'),
  });
  expect(await db.select().from(user).where(eq(user.email, 'twice@example.com'))).toHaveLength(1);
});

it('leaves the invitation open when the address was taken in the meantime', async () => {
  const me = await person('inviter-2', 'owner');
  const { row, token } = await makeInvite({
    email: 'late@example.com',
    role: 'viewer',
    createdBy: me.id,
  });
  await person('late', 'viewer');
  const answer = await acceptInvite(token, 'Late', PASSWORD);
  expect(answer).toMatchObject({ ok: false, why: expect.stringContaining('already signs in') });
  const left = (await db.select().from(invite).where(eq(invite.id, row.id)))[0];
  expect(left?.acceptedAt).toBeNull();
});

it('keeps an invitation when the person who sent it is removed', async () => {
  await person('keeper', 'owner');
  const gone = await person('leaver', 'owner');
  const { row } = await makeInvite({
    email: 'orphan@example.com',
    role: 'viewer',
    createdBy: gone.id,
  });
  expect(await removePerson(gone.id)).toEqual({ revoked: [] });
  const left = (await db.select().from(invite).where(eq(invite.id, row.id)))[0];
  expect(left).toBeDefined();
  expect(left?.createdBy).toBeNull();
});

it('spends a reset link once when it is used twice at the same moment', async () => {
  const me = await person('forgetful', 'viewer');
  const token = (await makeReset(me.id, me.email))!;
  const answers = await Promise.all([useReset(token, PASSWORD), useReset(token, `${PASSWORD}!`)]);
  expect(answers.filter((one) => one.ok)).toHaveLength(1);
  expect((await useReset(token, PASSWORD)).ok).toBe(false);
});

it('refuses a reset link that has run out', async () => {
  const me = await person('slow', 'viewer');
  const token = (await makeReset(me.id, me.email))!;
  const { passwordReset } = await import('../db/schema.js');
  await db
    .update(passwordReset)
    .set({ expiresAt: new Date(0) })
    .where(eq(passwordReset.userId, me.id));
  expect(await useReset(token, PASSWORD)).toMatchObject({
    ok: false,
    why: expect.stringContaining('expired'),
  });
});

function codeNow(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

it('lets an authenticator code be spent once', async () => {
  const secret = 'JBSWY3DPEHPK3PXP';
  const me = await person('totp-1', 'viewer', { totpSecret: secret });
  const row = { id: me.id, totpSecret: secret };
  const code = codeNow(secret);
  expect(await spendAuthenticatorCode(row, code)).toBe(true);
  expect(await spendAuthenticatorCode(row, code)).toBe(false);
  expect(await spendAuthenticatorCode(row, '000000')).toBe(false);
});
