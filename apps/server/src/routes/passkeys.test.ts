// Passkeys end to end over HTTP, signed by an authenticator in software: adding one, signing in with
// it, everything that must not work, and what ends one.

import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import { type Quirks, softAuthenticator } from '../access/softAuthenticator.js';

const ORIGIN = 'https://fleet.example.com';
process.env.FS_CONSOLE_URL = ORIGIN;

const { db } = await import('../db/client.js');
const { asOwner } = await import('../db/org.js');
const { audit, passkey, session, user } = await import('../db/schema.js');
const { hashPassword, checkPassword } = await import('../auth/password.js');
const { makeReset } = await import('../access/reset.js');
const { passkeySite } = await import('../access/passkeySite.js');
const { setPassword } = await import('../cli/commands.js');
const { env } = await import('../config/env.js');
const { limits } = await import('../config/limits.js');
const { removePerson } = await import('../domain/people/index.js');
const { restoreFromTrash, trashPage } = await import('../domain/trash/index.js');
const { codeAt, newTotpSecret } = await import('../infra/totp.js');
const { deps } = await import('../ports/index.js');
const { memoryState } = await import('../ports/memory.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const NEXT = 'another password long enough';
const passwordHash = await hashPassword(PASSWORD);
let skipped = 0;
const app = buildApp({ ...deps(), state: memoryState(() => Date.now() + skipped) });

const post = (path: string, body: unknown = {}, cookie = '') =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

let made = 0;

/// A new person for every test, so no test inherits another's passkeys or count of tries.
async function person(more: { totpSecret?: string; totpBackupHashes?: string[] } = {}) {
  made += 1;
  const id = `pk-${made}`;
  const email = `${id}@example.com`;
  await db.insert(user).values({ id, email, name: id, role: 'viewer', passwordHash });
  const cookie = cookieOf(await post('/v1/auth/sign-in', { email, password: PASSWORD }));
  if (more.totpSecret) await db.update(user).set(more).where(eq(user.id, id));
  return { id, email, cookie, secret: more.totpSecret };
}
type Person = Awaited<ReturnType<typeof person>>;

type Creation = {
  challenge: string;
  user: { id: string };
  rp: { id: string; name: string };
  excludeCredentials: { id: string }[];
  authenticatorSelection: Record<string, unknown>;
};

const codeNow = (secret: string, step = 0) =>
  codeAt(secret, Math.floor(Date.now() / 30_000) + step);

const start = (who: Person, body: object = {}) =>
  post(
    '/v1/auth/passkeys/start',
    { password: PASSWORD, code: who.secret && codeNow(who.secret), ...body },
    who.cookie,
  );

const options = async (who: Person) => {
  const res = await start(who);
  expect(res.status).toBe(200);
  return (await res.json()) as Creation;
};

const finish = (who: Person, answer: unknown, name = 'Phone') =>
  post('/v1/auth/passkeys', { name, answer }, who.cookie);

/// A passkey this person holds, and its id in the list.
async function holding(who: Person, name = 'Phone', quirks: Quirks = {}) {
  const device = softAuthenticator(ORIGIN);
  const res = await finish(who, device.create(await options(who), quirks), name);
  expect(res.status).toBe(201);
  return { device, id: ((await res.json()) as { id: string }).id };
}

const ask = async () =>
  (await (await post('/v1/auth/sign-in/passkey/start')).json()) as { challenge: string };

const signIn = (answer: unknown, code?: string) =>
  post('/v1/auth/sign-in/passkey', { answer, code });

const remove = (who: Person, id: string, body: object = { password: PASSWORD }) =>
  post(`/v1/auth/passkeys/${id}/remove`, body, who.cookie);

const list = async (who: Person) => {
  const res = await app.request('/v1/auth/passkeys', { headers: { cookie: who.cookie } });
  expect(res.status).toBe(200);
  return ((await res.json()) as { passkeys: { id: string; name: string; lastUsedAt: unknown }[] })
    .passkeys;
};

const sessionsOf = async (id: string) =>
  (await db.select().from(session).where(eq(session.userId, id))).length;

const wrongPasswords = async (who: Person, times: number) => {
  for (let i = 0; i < times; i += 1)
    await post('/v1/auth/sign-in', { email: who.email, password: `wrong ${i}` });
};

beforeEach(() => {
  skipped = 0;
  Object.assign(env, { consoleUrl: ORIGIN });
});

it('signs in with a passkey added in Account, and says when it was last used', async () => {
  const who = await person();
  const { device, id } = await holding(who, '  My phone ');
  expect(await list(who)).toMatchObject([{ id, name: 'My phone', lastUsedAt: null }]);

  const res = await signIn(device.get(await ask()));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ id: who.id, email: who.email });
  const me = await app.request('/v1/auth/me', { headers: { cookie: cookieOf(res) } });
  expect(await me.json()).toMatchObject({ id: who.id });
  expect((await list(who))[0]?.lastUsedAt).not.toBeNull();
});

it('asks the browser for a passkey it can offer later, and never for a second on one device', async () => {
  const who = await person();
  const { device } = await holding(who);
  const asked = await options(who);
  expect(asked.authenticatorSelection).toEqual({
    residentKey: 'required',
    requireResidentKey: true,
    userVerification: 'required',
  });
  expect(asked.rp.id).toBe('fleet.example.com');
  expect(Buffer.from(asked.user.id, 'base64url').toString()).toBe(who.id);
  expect(asked.excludeCredentials.map((one) => one.id)).toEqual([device.id]);
});

it('adds nothing for a wrong password, or for the password alone while two-factor is on', async () => {
  const plain = await person();
  expect((await start(plain, { password: 'wrong' })).status).toBe(401);
  const guarded = await person({ totpSecret: newTotpSecret() });
  expect((await start(guarded, { code: undefined })).status).toBe(401);
  expect((await start(guarded, { password: undefined })).status).toBe(401);
  expect((await start(guarded)).status).toBe(200);
});

it.each<[string, Quirks, boolean?]>([
  ['made without checking who holds the device', { verified: false }],
  ['made at another origin', { origin: 'https://evil.example.net' }],
  ['made for another host', { host: 'evil.example.net' }],
  ['the authenticator could not store', {}, false],
])('does not keep a passkey %s', async (_, quirks, rk) => {
  const who = await person();
  const answer = softAuthenticator(ORIGIN).create(await options(who), quirks, rk);
  expect((await finish(who, answer)).status).toBe(400);
  expect(await list(who)).toEqual([]);
});

it('takes an answer once, in time, and only while the account is as it was', async () => {
  const who = await person();
  const first = softAuthenticator(ORIGIN).create(await options(who), {}, true);
  expect((await finish(who, first)).status).toBe(201);
  expect((await finish(who, first)).status).toBe(400);

  const late = softAuthenticator(ORIGIN).create(await options(who));
  skipped = limits.access.passkeyPending + 1;
  expect((await finish(who, late)).status).toBe(400);
  skipped = 0;

  const stale = softAuthenticator(ORIGIN).create(await options(who));
  await post('/v1/auth/password', { current: PASSWORD, next: NEXT }, who.cookie);
  expect((await finish(who, stale)).status).toBe(409);
  expect(await list(who)).toHaveLength(1);
});

it('refuses a passkey somebody already signs in with, and one past the most a person may hold', async () => {
  const [one, two] = [await person(), await person()];
  const { device } = await holding(one);
  expect((await finish(two, device.create(await options(two)))).status).toBe(409);

  const spare = softAuthenticator(ORIGIN).create(await options(two));
  await db.insert(passkey).values(
    Array.from({ length: limits.access.passkeysMost }, (_, i) => ({
      id: `full-${i}`,
      userId: two.id,
      credentialId: `full-${i}`,
      publicKey: 'x',
      counter: 0,
      name: `${i}`,
    })),
  );
  expect((await start(two)).status).toBe(409);
  expect((await finish(two, spare)).status).toBe(409);
});

it('ends the other sessions with a removed passkey, which stops working at once', async () => {
  const who = await person();
  const { device, id } = await holding(who);
  expect((await signIn(device.get(await ask()))).status).toBe(200);
  expect(await sessionsOf(who.id)).toBe(2);

  expect((await remove(who, id, { password: 'wrong' })).status).toBe(401);
  expect((await remove(who, id)).status).toBe(200);
  expect(await sessionsOf(who.id)).toBe(1);
  expect((await signIn(device.get(await ask()))).status).toBe(401);
  expect((await remove(who, id)).status).toBe(404);
});

it('removes a passkey for a code alone while two-factor is on', async () => {
  const who = await person({ totpSecret: newTotpSecret() });
  const { id } = await holding(who);
  expect((await remove(who, id, { code: '000000' })).status).toBe(401);
  // The step after this one: the code of this step was spent when the passkey was added.
  expect((await remove(who, id, { code: codeNow(who.secret!, 1) })).status).toBe(200);
  expect(await list(who)).toEqual([]);
});

it('opens no session for a sign-in that read the passkey just before it was removed', async () => {
  const { openWithPasskey, readPasskey } = await import('../access/passkeySignIn.js');
  const who = await person();
  const { device, id } = await holding(who);
  const answer = device.get(await ask());
  const proof = await readPasskey(passkeySite()!, {
    ...answer,
    response: { ...answer.response, userHandle: answer.response.userHandle! },
  });
  expect((await remove(who, id)).status).toBe(200);
  expect(await openWithPasskey(proof!)).toBeNull();
  expect(await sessionsOf(who.id)).toBe(1);
});

it('asks for no code after a verified passkey, and for one after an unverified', async () => {
  const who = await person({ totpSecret: newTotpSecret() });
  const { device } = await holding(who);
  expect(await (await signIn(device.get(await ask()))).json()).toMatchObject({ id: who.id });

  const answer = device.get(await ask(), { verified: false });
  const half = await signIn(answer);
  expect(half.status).toBe(200);
  expect(half.headers.get('set-cookie')).toBeNull();
  expect(await half.json()).toEqual({ twoFactor: true });
  expect((await signIn(answer, '000000')).status).toBe(401);
  // The step after this one: the code of this step was spent when the passkey was added.
  const whole = await signIn(answer, codeNow(who.secret!, 1));
  expect(await whole.json()).toMatchObject({ id: who.id });
  expect(cookieOf(whole)).not.toBe('');
  expect((await signIn(answer, '000000')).status).toBe(401);
});

it('signs in with an unverified passkey alone while two-factor is off', async () => {
  const who = await person();
  const { device } = await holding(who);
  expect((await signIn(device.get(await ask(), { verified: false }))).status).toBe(200);
});

it('refuses every wrong answer with one text', async () => {
  const [who, other] = [await person(), await person()];
  const { device } = await holding(who, 'Key', { counter: 5 });
  const otherHandle = Buffer.from(other.id).toString('base64url');
  const good = device.get(await ask(), { counter: 6 });
  const wrong: [string, unknown][] = [
    ['another origin', device.get(await ask(), { counter: 6, origin: 'https://evil.example.net' })],
    ['another host', device.get(await ask(), { counter: 6, host: 'evil.example.net' })],
    ['a counter that did not grow', device.get(await ask(), { counter: 5 })],
    ['no handle', device.get(await ask(), { counter: 6, handle: undefined })],
    ["another person's handle", device.get(await ask(), { counter: 6, handle: otherHandle })],
    ['a challenge never given', device.get({ challenge: 'made-up' }, { counter: 6 })],
    ['a passkey nobody has', softAuthenticator(ORIGIN).get(await ask(), { counter: 6 })],
    [
      'a changed signature',
      {
        ...good,
        response: { ...good.response, signature: device.get(await ask()).response.signature },
      },
    ],
    ['no answer', undefined],
  ];
  for (const [what, answer] of wrong) {
    const res = await signIn(answer);
    expect(res.status, what).toBe(401);
    expect(await res.json(), what).toEqual({ error: 'that passkey does not sign in here' });
  }

  expect((await signIn(good)).status).toBe(200);
  expect((await signIn(good)).status, 'a used challenge').toBe(401);
  const late = device.get(await ask(), { counter: 7 });
  skipped = limits.access.passkeyPending + 1;
  expect((await signIn(late)).status, 'an expired challenge').toBe(401);
});

it('opens one session for one answer sent twice, and for two answers with one counter', async () => {
  const who = await person();
  const synced = (await holding(who, 'Synced')).device;
  const answer = synced.get(await ask());
  const twice = await Promise.all([signIn(answer), signIn(answer)]);
  expect(twice.map((res) => res.status).sort()).toEqual([200, 401]);

  const counting = (await holding(who, 'Key', { counter: 1 })).device;
  const pair = [
    counting.get(await ask(), { counter: 2 }),
    counting.get(await ask(), { counter: 2 }),
  ];
  const both = await Promise.all(pair.map((one) => signIn(one)));
  expect(both.map((res) => res.status).sort()).toEqual([200, 401]);
});

it('counts wrong codes with wrong passwords, and lets a verified passkey past the wait', async () => {
  const who = await person({ totpSecret: newTotpSecret() });
  const { device } = await holding(who);
  await wrongPasswords(who, limits.access.attempts - 1);
  const answer = device.get(await ask(), { verified: false });
  expect((await signIn(answer, '000000')).status).toBe(401);

  expect((await signIn(answer, codeNow(who.secret!, 1))).status).toBe(429);
  const byPassword = { email: who.email, password: PASSWORD };
  expect((await post('/v1/auth/sign-in', byPassword)).status).toBe(429);
  expect((await signIn(device.get(await ask()))).status).toBe(200);
  expect((await post('/v1/auth/sign-in', byPassword)).status).toBe(429);
});

/// Makes every delete of a passkey fail, as a full disk would.
async function whilePasskeysStay(work: () => Promise<void>) {
  await asOwner(() =>
    db.execute(sql`create function app.no_passkey_delete() returns trigger language plpgsql
      as $$ begin raise exception 'passkeys stay'; end $$`),
  );
  await asOwner(() =>
    db.execute(sql`create trigger no_passkey_delete before delete on passkey
      for each row execute function app.no_passkey_delete()`),
  );
  try {
    await work();
  } finally {
    await asOwner(() => db.execute(sql`drop function app.no_passkey_delete() cascade`));
  }
}

it.each([
  [
    'the mailed link',
    async (who: Person) => {
      const token = await makeReset(who.id, who.email);
      return (await post('/v1/auth/reset', { token, password: NEXT })).status === 200;
    },
  ],
  ['the CLI', async (who: Person) => (await setPassword(who.email, NEXT)).ok],
])('removes every passkey in a reset by %s, or changes nothing', async (_, reset) => {
  const who = await person();
  await holding(who);
  await whilePasskeysStay(async () => {
    expect(await reset(who).catch(() => false)).toBe(false);
  });
  const hash = async () =>
    (await db.select({ hash: user.passwordHash }).from(user).where(eq(user.id, who.id)))[0]!.hash;
  expect(await checkPassword(PASSWORD, await hash())).toBe(true);
  expect(await list(who)).toHaveLength(1);

  expect(await reset(who)).toBe(true);
  expect(await checkPassword(NEXT, await hash())).toBe(true);
  expect(await sessionsOf(who.id)).toBe(0);
  expect(await db.select().from(passkey).where(eq(passkey.userId, who.id))).toEqual([]);
});

it('keeps passkeys through a password change', async () => {
  const who = await person();
  const { device } = await holding(who);
  await post('/v1/auth/password', { current: PASSWORD, next: NEXT }, who.cookie);
  expect((await signIn(device.get(await ask()))).status).toBe(200);
});

it('does not bring passkeys back with a person restored from the trash', async () => {
  const who = await person();
  const { device } = await holding(who);
  await removePerson(who.id);
  expect((await signIn(device.get(await ask()))).status).toBe(401);
  const item = (await trashPage()).items.find((one) => one.recordId === who.id);
  expect(await restoreFromTrash(item!.id)).toHaveProperty('item');
  expect((await signIn(device.get(await ask()))).status).toBe(401);
});

it("neither lists nor removes another person's passkey", async () => {
  const [who, other] = [await person(), await person()];
  const { id } = await holding(who);
  expect(await list(other)).toEqual([]);
  expect((await remove(other, id)).status).toBe(404);
  expect(await list(who)).toHaveLength(1);
});

it('leaves an audit row with the name for each passkey added and removed', async () => {
  const who = await person();
  const { id } = await holding(who, 'Work laptop');
  await remove(who, id);
  const rows = await db
    .select({ action: audit.action, detail: audit.detail })
    .from(audit)
    .where(and(eq(audit.target, who.id), sql`${audit.action} like 'users.passkey.%'`))
    .orderBy(audit.id);
  expect(rows.map((row) => row.action)).toEqual(['users.passkey.add', 'users.passkey.remove']);
  for (const row of rows) expect(JSON.stringify(row.detail)).toContain('Work laptop');
});

it.each(['', 'http://fleet.example.com', 'http://localhost.example.com', 'https://192.0.2.7'])(
  'offers no passkeys at "%s", and still lists and removes them',
  async (consoleUrl) => {
    const who = await person();
    const { device, id } = await holding(who);
    const answer = device.get(await ask());
    Object.assign(env, { consoleUrl });
    for (const res of [
      await start(who),
      await finish(who, answer),
      await post('/v1/auth/sign-in/passkey/start'),
      await signIn(answer),
    ])
      expect(res.status).toBe(503);
    expect(await (await app.request('/v1/brand')).json()).toMatchObject({ passkeyOrigin: null });
    expect(await list(who)).toHaveLength(1);
    expect((await remove(who, id)).status).toBe(200);
  },
);

it('names the origin passkeys work at', () => {
  expect(passkeySite('http://localhost:5182')).toEqual({
    origin: 'http://localhost:5182',
    host: 'localhost',
  });
  expect(passkeySite('https://fleet.example.com:8443/x')?.origin).toBe(
    'https://fleet.example.com:8443',
  );
  expect(passkeySite('https://[2001:db8::1]')).toBeNull();
});

it('limits how many sign-ins one address starts, until the window closes', async () => {
  skipped = limits.access.passkeyStartWindow + 1;
  for (let i = 0; i < limits.access.passkeyStarts; i += 1)
    expect((await post('/v1/auth/sign-in/passkey/start')).status).toBe(200);
  const refused = await post('/v1/auth/sign-in/passkey/start');
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
});
