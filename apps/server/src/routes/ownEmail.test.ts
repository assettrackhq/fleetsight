// A new sign-in address: asked for with full proof, changed only by the link mailed to it, and the
// old address is told once it has.

import { createHmac } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Letter } from '../infra/mail.js';

process.env.FS_CONSOLE_URL = 'https://fleet.example.com';

const mail = vi.hoisted(() => ({ on: true, delivers: true, sent: [] as Letter[] }));
vi.mock('../infra/mail.js', () => ({
  mailConfigured: () => mail.on,
  sendMail: async (letter: Letter) => {
    if (mail.delivers) mail.sent.push(letter);
    return mail.delivers;
  },
}));

const { db } = await import('../db/client.js');
const { acrossOrgs, asOwner, withOrg } = await import('../db/org.js');
const { audit, organization, passwordReset, user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { useEmailChange } = await import('../access/emailChange.js');
const { makeReset } = await import('../access/reset.js');
const { env } = await import('../config/env.js');
const { limits } = await import('../config/limits.js');
const { base32Decode, newTotpSecret } = await import('../infra/totp.js');
const { deps } = await import('../ports/index.js');
const { memoryState } = await import('../ports/memory.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const passwordHash = await hashPassword(PASSWORD);
let skipped = 0;
const memory = memoryState(() => Date.now() + skipped);
/// Runs once, after the first read of a key that starts so and before its reader gets the value.
let meanwhile: { key: string; run: () => Promise<unknown> } | null = null;
const app = buildApp({
  ...deps(),
  state: {
    ...memory,
    async get<T>(key: string) {
      const value = await memory.get<T>(key);
      if (meanwhile && key.startsWith(meanwhile.key)) {
        const { run } = meanwhile;
        meanwhile = null;
        await run();
      }
      return value;
    },
  },
});

const post = (path: string, body: unknown, cookie = '') =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

const signIn = (email: string, code?: string) =>
  post('/v1/auth/sign-in', { email, password: PASSWORD, code });

/// The code an authenticator shows now.
function totpAt(secret: string): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

let made = 0;

/// A new person for every test, so no test inherits another's count of tries.
async function person(more: { totpSecret?: string } = {}) {
  made += 1;
  const id = `u-${made}`;
  const email = `${id}@example.com`;
  await db.insert(user).values({ id, email, name: id, role: 'viewer', passwordHash });
  const cookie = (await signIn(email)).headers.get('set-cookie') ?? '';
  if (more.totpSecret) await db.update(user).set(more).where(eq(user.id, id));
  return { id, email, cookie, next: `${id}-new@example.com` };
}

const ask = (who: { cookie: string }, body: Record<string, unknown>) =>
  post('/v1/auth/email', { password: PASSWORD, ...body }, who.cookie);

const confirm = (token: string, cookie = '') => post('/v1/auth/email/confirm', { token }, cookie);

const mailsLinks = async (who: { cookie: string }) => {
  const res = await app.request('/v1/auth/me', { headers: { cookie: who.cookie } });
  return ((await res.json()) as { limits: { mailsLinks: boolean } }).limits.mailsLinks;
};

const lettersTo = (address: string) => mail.sent.filter((letter) => letter.to === address);

/// The token in the letter to this address. A notice from the test before may still arrive in
/// `mail.sent`, so a letter is found by who it is to and not by its place.
const tokenTo = (address: string) =>
  /https:\/\/fleet\.example\.com\/confirm-email\/([\w-]+)/.exec(
    lettersTo(address)[0]?.text ?? '',
  )?.[1] ?? '';

const emailOf = async (id: string) =>
  (await db.select({ email: user.email }).from(user).where(eq(user.id, id)))[0]?.email;

beforeEach(() => {
  mail.on = true;
  mail.delivers = true;
  mail.sent.length = 0;
  skipped = 0;
  meanwhile = null;
});

it('mails a link to the new address and changes nothing until it is used', async () => {
  const who = await person();
  expect((await ask(who, { email: ` ${who.next.toUpperCase()} ` })).status).toBe(200);
  expect(tokenTo(who.next)).not.toBe('');
  expect(lettersTo(who.email)).toEqual([]);
  expect(await emailOf(who.id)).toBe(who.email);
});

it('refuses a wrong password and mails nothing', async () => {
  const who = await person();
  expect((await ask(who, { email: who.next, password: 'not it' })).status).toBe(401);
  expect((await post('/v1/auth/email', { email: who.next, password: PASSWORD })).status).toBe(401);
  expect(lettersTo(who.next)).toEqual([]);
});

it('asks for the password and the code while two-step is on', async () => {
  const totpSecret = newTotpSecret();
  const who = await person({ totpSecret });
  const code = totpAt(totpSecret);
  expect((await ask(who, { email: who.next })).status).toBe(401);
  expect((await ask(who, { email: who.next, code: 'abcdef' })).status).toBe(401);
  // The code is still good after this one: a wrong password does not spend it.
  expect((await ask(who, { email: who.next, code, password: 'not it' })).status).toBe(401);
  expect(lettersTo(who.next)).toEqual([]);
  expect((await ask(who, { email: who.next, code })).status).toBe(200);
});

it('changes the address once, ends the other sessions and tells the old address', async () => {
  const who = await person();
  const other = (await signIn(who.email)).headers.get('set-cookie') ?? '';
  expect(await makeReset(who.id, who.email)).not.toBeNull();
  await ask(who, { email: who.next });
  const token = tokenTo(who.next);

  expect((await confirm(token, who.cookie)).status).toBe(200);
  expect(await emailOf(who.id)).toBe(who.next);
  expect((await confirm(token)).status).toBe(400);

  expect((await app.request('/v1/auth/me', { headers: { cookie: who.cookie } })).status).toBe(200);
  expect((await app.request('/v1/auth/me', { headers: { cookie: other } })).status).toBe(401);
  expect((await signIn(who.email)).status).toBe(401);
  expect((await signIn(who.next)).status).toBe(200);
  // A reset asked for just before the change and minted just after it must not reach the old mailbox.
  expect(await makeReset(who.id, who.email)).toBeNull();
  expect(await db.select().from(passwordReset).where(eq(passwordReset.userId, who.id))).toEqual([]);

  const rows = await db.select().from(audit).where(eq(audit.target, who.id));
  expect(rows.map(({ action, actorId, detail }) => ({ action, actorId, detail }))).toEqual([
    {
      action: 'users.email',
      actorId: who.id,
      detail: { from: who.email, to: who.next, sessionsEnded: 1 },
    },
  ]);
  await vi.waitFor(() => expect(lettersTo(who.email)).toHaveLength(1));
  expect(lettersTo(who.email)[0]?.text).not.toContain(who.next);
});

it('changes nothing when the change cannot be recorded, and the link still works', async () => {
  const who = await person();
  await ask(who, { email: who.next });
  const token = tokenTo(who.next);
  const lost = async () => {
    throw new Error('no audit');
  };
  await expect(useEmailChange(token, undefined, lost)).rejects.toThrow('no audit');
  expect(await emailOf(who.id)).toBe(who.email);
  expect((await confirm(token)).status).toBe(200);
});

it('changes the address once when the link is used twice at the same time', async () => {
  const who = await person();
  await ask(who, { email: who.next });
  const token = tokenTo(who.next);
  const both = await Promise.all([confirm(token), confirm(token)]);
  expect(both.map((res) => res.status).sort()).toEqual([200, 400]);
});

it('keeps only the newest link working, and none that was never made', async () => {
  const who = await person();
  await ask(who, { email: `first-${who.next}` });
  await ask(who, { email: who.next });
  const [first, second] = [tokenTo(`first-${who.next}`), tokenTo(who.next)];
  expect((await confirm(first)).status).toBe(400);
  expect((await confirm('')).status).toBe(400);
  expect((await confirm('x'.repeat(60))).status).toBe(400);
  expect((await confirm(second)).status).toBe(200);
});

it('never lets an older link in use defeat a newer one that was mailed', async () => {
  const who = await person();
  await ask(who, { email: `first-${who.next}` });
  let reached = () => {};
  let answered = () => {};
  const inUse = new Promise<void>((done) => {
    reached = done;
  });
  const newerAnswered = new Promise<void>((done) => {
    answered = done;
  });
  // The newer ask may have to wait for the use of the older link, so it is given time, not awaited.
  meanwhile = {
    key: 'email-change:',
    run: () => {
      reached();
      return Promise.race([newerAnswered, new Promise((done) => setTimeout(done, 1000))]);
    },
  };
  const using = confirm(tokenTo(`first-${who.next}`), who.cookie);
  // Sent from here and not from `run`, which is inside the transaction of the use.
  await inUse;
  const asked = await ask(who, { email: who.next });
  answered();
  const older = await using;
  expect([older.status, asked.status]).toContain(200);
  if (asked.status === 200) expect((await confirm(tokenTo(who.next))).status).toBe(200);
});

it('does not take a spent link again once the person is back at the old address', async () => {
  const who = await person();
  await ask(who, { email: who.next });
  const token = tokenTo(who.next);
  expect((await confirm(token)).status).toBe(200);
  await db.update(user).set({ email: who.email }).where(eq(user.id, who.id));
  expect((await confirm(token)).status).toBe(400);
  expect(await emailOf(who.id)).toBe(who.email);
});

it('mails no link on a proof given before two-step was turned on', async () => {
  const who = await person();
  // The first count of tries is read after the session's row and before the password is checked.
  meanwhile = {
    key: `tries:proof:${who.id}`,
    run: async () => {
      await db.update(user).set({ totpSecret: newTotpSecret() }).where(eq(user.id, who.id));
    },
  };
  expect((await ask(who, { email: who.next })).status).toBe(409);
  expect(meanwhile).toBeNull();
  expect(lettersTo(who.next)).toEqual([]);
});

it('drops a link asked for before two-step was turned on', async () => {
  const who = await person();
  await ask(who, { email: who.next });
  await db.update(user).set({ totpSecret: newTotpSecret() }).where(eq(user.id, who.id));
  expect((await confirm(tokenTo(who.next))).status).toBe(400);
  expect(await emailOf(who.id)).toBe(who.email);
});

/// The embedded database has one connection and cannot deadlock, so the order itself is held: a row
/// this transaction has locked or rewritten carries its id.
it('locks the person before their reset row, wherever a reset row is written', async () => {
  await asOwner(() =>
    db.execute(sql`create function person_first() returns trigger language plpgsql as $$
      begin
        if not exists (
          select from "user" where id = coalesce(new.user_id, old.user_id)
            and pg_current_xact_id()::text in (xmin::text, xmax::text)
        ) then raise exception 'the reset row is written before the person is locked'; end if;
        return coalesce(new, old);
      end $$`),
  );
  await asOwner(() =>
    db.execute(sql`create trigger person_first before insert or update or delete
      on password_reset for each row execute function person_first()`),
  );
  try {
    const who = await person();
    const reset = await makeReset(who.id, who.email);
    const spent = await post('/v1/auth/reset', { token: reset, password: PASSWORD });
    expect(spent.status).toBe(200);
    expect(await makeReset(who.id, who.email)).not.toBeNull();
    const cookie = (await signIn(who.email)).headers.get('set-cookie') ?? '';
    expect((await ask({ cookie }, { email: who.next })).status).toBe(200);
    expect((await confirm(tokenTo(who.next))).status).toBe(200);
  } finally {
    await asOwner(() => db.execute(sql`drop function person_first() cascade`));
  }
});

it('forgets the link once its time is up', async () => {
  const who = await person();
  await ask(who, { email: who.next });
  skipped = limits.access.emailChange;
  expect((await confirm(tokenTo(who.next))).status).toBe(400);
  expect(await emailOf(who.id)).toBe(who.email);
});

it('drops a link asked for under a password that has since changed', async () => {
  const who = await person();
  await ask(who, { email: who.next });
  const next = 'another password long enough';
  expect((await post('/v1/auth/password', { current: PASSWORD, next }, who.cookie)).status).toBe(
    200,
  );
  expect((await confirm(tokenTo(who.next))).status).toBe(400);
  expect(await emailOf(who.id)).toBe(who.email);
});

it('refuses an address somebody signs in with, in this organisation or another', async () => {
  const who = await person();
  const neighbour = await person();
  await acrossOrgs(() => db.insert(organization).values({ id: 'org-far', name: 'Far' }));
  await withOrg('org-far', () =>
    db
      .insert(user)
      .values({ id: 'u-far', email: 'far@example.com', name: 'Far', role: 'viewer', passwordHash }),
  );
  expect((await ask(who, { email: neighbour.email })).status).toBe(409);
  expect((await ask(who, { email: 'far@example.com' })).status).toBe(409);
  expect(lettersTo(who.next)).toEqual([]);
});

it('refuses the link when somebody took the address while it waited', async () => {
  const who = await person();
  await ask(who, { email: who.next });
  await db
    .insert(user)
    .values({ id: 'u-quick', email: who.next, name: 'Quick', role: 'viewer', passwordHash });
  expect((await confirm(tokenTo(who.next), who.cookie)).status).toBe(409);
  expect(await emailOf(who.id)).toBe(who.email);
  expect((await app.request('/v1/auth/me', { headers: { cookie: who.cookie } })).status).toBe(200);
});

it('refuses what is not an address, and the one already in use', async () => {
  const who = await person();
  for (const email of ['', 'nobody', 'a@b@c', who.email, 7]) {
    expect((await ask(who, { email })).status).toBe(400);
  }
  expect(lettersTo(who.next)).toEqual([]);
});

it('slows down a person who keeps asking', async () => {
  const who = await person();
  for (let i = 0; i < limits.access.attempts; i++) {
    expect((await ask(who, { email: `${i}-${who.next}` })).status).toBe(200);
  }
  expect((await ask(who, { email: who.next })).status).toBe(429);
  expect(lettersTo(who.next)).toEqual([]);
});

it('says so when the install sends no mail or the relay refuses the letter', async () => {
  const who = await person();
  expect(await mailsLinks(who)).toBe(true);
  mail.delivers = false;
  expect((await ask(who, { email: who.next })).status).toBe(502);
  mail.on = false;
  expect((await ask(who, { email: who.next })).status).toBe(503);
  expect(await mailsLinks(who)).toBe(false);
});

it('says so when the relay is set and the address of the console is not', async () => {
  const who = await person();
  const set = env as { consoleUrl: string };
  const before = set.consoleUrl;
  set.consoleUrl = '';
  try {
    expect((await ask(who, { email: who.next })).status).toBe(503);
    expect(await mailsLinks(who)).toBe(false);
    expect(lettersTo(who.next)).toEqual([]);
  } finally {
    set.consoleUrl = before;
  }
  expect(await mailsLinks(who)).toBe(true);
});
