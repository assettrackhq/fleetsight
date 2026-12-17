// The two flows nobody wants to find broken: an invitation accepted, and a second step proven.
// One throwaway database per run, and the codes are computed here rather than taken on trust.
import { createHmac } from 'node:crypto';
import { expect, it, vi } from 'vitest';

// The database handle opens on import and reads this, so it is set before anything is imported.

const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { invite, user } = await import('../db/schema.js');
const { acceptInvite, makeInvite, outstandingInvites, remintInvite } = await import('./invite.js');
const { checkSecondStep, confirmTwoFactor, startTwoFactor, stopTwoFactor } = await import(
  './twofactor.js'
);
const { base32Decode } = await import('../infra/totp.js');
const { deps, install } = await import('../ports/index.js');
const { memoryState } = await import('../ports/memory.js');

/** RFC 6238 again, written out here so a test does not ask the code under test what to expect. */
function codeNow(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

let people = 0;
async function owner() {
  people += 1;
  return (
    await db
      .insert(user)
      .values({
        id: `u${people}`,
        email: `owner${people}@example.com`,
        name: 'An Owner',
        role: 'owner',
        passwordHash: 'not a real hash',
      })
      .returning()
  )[0]!;
}

const PASSWORD = 'a password long enough';

it('turns an invitation into a user with the role it carried', async () => {
  const me = await owner();
  const { row, token } = await makeInvite({
    email: 'New@Example.com ',
    role: 'operator',
    createdBy: me.id,
  });

  expect(row.email).toBe('new@example.com');
  expect(row.tokenHash).not.toContain(token);
  expect((await outstandingInvites()).map((one) => one.id)).toContain(row.id);

  const done = await acceptInvite(token, 'A New Hand', PASSWORD);
  expect(done).toEqual({ ok: true, userId: expect.any(String), name: 'A New Hand' });

  const made = (await db.select().from(user).where(eq(user.email, 'new@example.com')))[0];
  expect(made?.role).toBe('operator');
  expect(made?.name).toBe('A New Hand');
  expect(made?.passwordHash).not.toContain(PASSWORD);
});

it('spends the link: the same token does not work twice, and the invitation leaves the list', async () => {
  const me = await owner();
  const { row, token } = await makeInvite({
    email: 'once@example.com',
    role: 'viewer',
    createdBy: me.id,
  });

  expect((await acceptInvite(token, 'First', PASSWORD)).ok).toBe(true);
  expect(await acceptInvite(token, 'Second', PASSWORD)).toEqual({
    ok: false,
    why: expect.any(String),
  });
  expect((await outstandingInvites()).map((one) => one.id)).not.toContain(row.id);
});

it('refuses an invitation that has run out, and one with too short a password', async () => {
  const me = await owner();
  const stale = await makeInvite({ email: 'stale@example.com', role: 'viewer', createdBy: me.id });
  await db
    .update(invite)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(invite.id, stale.row.id));
  expect(await acceptInvite(stale.token, 'Late', PASSWORD)).toEqual({
    ok: false,
    why: 'this link has expired',
  });

  const fresh = await makeInvite({ email: 'short@example.com', role: 'viewer', createdBy: me.id });
  expect(await acceptInvite(fresh.token, 'Short', 'eleven char')).toMatchObject({
    ok: false,
    why: expect.stringContaining('a password of at least'),
  });
  // Nothing was created, so the invitation is still there to use properly.
  expect((await acceptInvite(fresh.token, 'Proper', PASSWORD)).ok).toBe(true);
});

it('mints a new link and retires the one before it', async () => {
  const me = await owner();
  const first = await makeInvite({ email: 'again@example.com', role: 'viewer', createdBy: me.id });
  const second = await remintInvite(first.row.id);

  expect(second?.token).not.toBe(first.token);
  expect((await acceptInvite(first.token, 'Old link', PASSWORD)).ok).toBe(false);
  expect((await acceptInvite(second?.token ?? '', 'New link', PASSWORD)).ok).toBe(true);
});

it('turns two-step on only with a code the authenticator would show', async () => {
  const me = await owner();
  const { secret, uri } = await startTwoFactor(me);
  expect(uri).toContain(secret);

  expect(await confirmTwoFactor(me.id, '000000')).toBeNull();
  expect((await db.select().from(user).where(eq(user.id, me.id)))[0]?.totpSecret).toBeNull();

  const done = await confirmTwoFactor(me.id, codeNow(secret));
  expect(done?.backupCodes).toHaveLength(8);

  const row = (await db.select().from(user).where(eq(user.id, me.id)))[0];
  expect(row?.totpSecret).toBe(secret);
  // Only hashes are kept: a code must not be readable out of the row that stores it.
  expect(row?.totpBackupHashes).toHaveLength(8);
  expect(row?.totpBackupHashes).not.toContain(done?.backupCodes[0]);
});

it('spends a backup code on its one use, and keeps the rest', async () => {
  const me = await owner();
  const { secret } = await startTwoFactor(me);
  const codes = (await confirmTwoFactor(me.id, codeNow(secret)))?.backupCodes ?? [];
  const row = async () => (await db.select().from(user).where(eq(user.id, me.id)))[0]!;

  expect(await checkSecondStep(await row(), codes[0]!)).toBe(true);
  expect(await checkSecondStep(await row(), codes[0]!)).toBe(false);
  expect((await row()).totpBackupHashes).toHaveLength(7);

  // Written down with a dash and retyped without one: the same code either way.
  expect(await checkSecondStep(await row(), (codes[1] ?? '').replace('-', ''))).toBe(true);
  // The code that turned the step on was spent doing it.
  expect(await checkSecondStep(await row(), codeNow(secret))).toBe(false);
});

it('takes one code once when two confirms or two sign-ins race with it', async () => {
  const me = await owner();
  const { secret } = await startTwoFactor(me);
  const confirms = await Promise.all([
    confirmTwoFactor(me.id, codeNow(secret)),
    confirmTwoFactor(me.id, codeNow(secret)),
  ]);
  expect(confirms.filter(Boolean)).toHaveLength(1);
  const codes = confirms.find(Boolean)?.backupCodes ?? [];
  const [row] = await db.select().from(user).where(eq(user.id, me.id));
  const signIns = await Promise.all([
    checkSecondStep(row!, codes[0]!),
    checkSecondStep(row!, codes[0]!),
  ]);
  expect(signIns.filter(Boolean)).toHaveLength(1);
});

it('leaves nothing behind when two-step is turned off', async () => {
  const me = await owner();
  const { secret } = await startTwoFactor(me);
  await confirmTwoFactor(me.id, codeNow(secret));
  await stopTwoFactor(me.id);

  const row = (await db.select().from(user).where(eq(user.id, me.id)))[0];
  expect(row?.totpSecret).toBeNull();
  expect(row?.totpBackupHashes).toBeNull();
  expect(await checkSecondStep(row!, codeNow(secret))).toBe(false);
});

it('refuses a code twice for as long as any clock it fits could still take it', async () => {
  const me = await owner();
  const { secret } = await startTwoFactor(me);
  await confirmTwoFactor(me.id, codeNow(secret));
  const [row] = await db.select().from(user).where(eq(user.id, me.id));

  /// A code is taken one step early and one step late, so it is live across three steps. Spent
  /// at the very start of that span, it has to stay spent to the very end of it.
  const step = 30_000;
  const next = (Math.floor(Date.now() / step) + 2) * step;
  let now = next - step + 1;
  vi.useFakeTimers({ toFake: ['Date'] });
  const saved = deps();
  install({ ...saved, state: memoryState(() => now) });
  try {
    vi.setSystemTime(now);
    expect(await checkSecondStep(row!, codeNow(secret, next))).toBe(true);
    now += 2 * step;
    vi.setSystemTime(now);
    expect(await checkSecondStep(row!, codeNow(secret, next))).toBe(false);
  } finally {
    install(saved);
    vi.useRealTimers();
  }
});
