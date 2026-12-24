// The CLI's own checks: a key that really resolves, a seed that runs twice, a backup that
// opens. Each one is the thing an installer does on a box nobody will log into again.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const folder = mkdtempSync(join(tmpdir(), 'routly-'));

const { askRecompute, backupTo, issueKey, parse, seedOwner, setPassword } = await import(
  './commands.js'
);
const { pendingReplays } = await import('../adapters/engine/index.js');
const { checkPassword } = await import('../auth/password.js');
const { readApiKey } = await import('../access/apikey.js');
const { db } = await import('../db/client.js');
const { acrossOrgs } = await import('../db/org.js');
const { personByEmail } = await import('../domain/people/index.js');
const { apiKey, audit, event, organization, session, user, vehicle } = await import(
  '../db/schema.js'
);

it('reads a command line into a command, its words and its flags', () => {
  expect(parse(['key', 'issue', 'Nightly digest', '--owner', 'ops@example.com'])).toEqual({
    command: 'key',
    words: ['issue', 'Nightly digest'],
    flags: { owner: 'ops@example.com' },
  });
  /// A flag with nothing after it is `true` rather than swallowing the next flag's name, so
  /// `--owner --json` cannot issue a key for the address "--json".
  expect(parse(['key', '--owner', '--json']).flags).toEqual({ owner: true, json: true });
  expect(parse([])).toEqual({ command: '', words: [], flags: {} });
});

it('issues a key that resolves, and stores the hash rather than the token', async () => {
  await db.insert(user).values({
    id: 'u-cli',
    email: 'ops@example.com',
    name: 'Ops',
    role: 'operator',
    passwordHash: 'x',
  });
  await expect(issueKey('Nightly digest', 'nobody@x')).rejects.toThrow('nobody@x');
  const made = await issueKey('Nightly digest', 'Ops@Example.com');
  expect(made.token.startsWith('fsk_')).toBe(true);
  expect(made.prefix.startsWith('fsk_')).toBe(true);

  /// The point of the subcommand: the token it printed is a key this install accepts. A hash
  /// written differently here than in the HTTP route would pass every unit test and fail here.
  const read = await readApiKey(made.token);
  const resolved = read && 'key' in read ? read.key : undefined;
  expect(resolved?.id).toBe(made.id);
  expect(resolved?.role).toBe('operator');

  const row = (await db.select().from(apiKey)).at(0);
  expect(row).toMatchObject({ ownerUserId: 'u-cli', expiresAt: null, createdBy: 'Ops' });
  expect(row?.hash).not.toBe(made.token);
  expect(JSON.stringify(row)).not.toContain(made.token);

  const line = (await db.select().from(audit)).at(-1);
  expect(line?.action).toBe('keys.mint');
  expect(line?.actorName).toBe('cli');
  expect(line?.detail).toMatchObject({ name: 'Nightly digest', owner: 'u-cli', by: 'cli' });
  /// An audit line is read on a screen, so the token must not be on it either.
  expect(JSON.stringify(line)).not.toContain(made.token);
});

it('seeds one owner however often it runs, and the first vehicle once', async () => {
  const first = await seedOwner({ email: 'Owner@Example.com', ident: 'cam-a', vehicle: 'Van A' });
  expect(first.email).toBe('owner@example.com');
  expect(typeof first.password).toBe('string');
  expect(first.vehicle).toBe('Van A');

  /// Run twice on a box that is already set up: a second password would lock out the person who is
  /// already signed in with the first.
  const again = await seedOwner({ email: 'owner@example.com', ident: 'cam-a', vehicle: 'Van A' });
  expect(again.password).toBeNull();
  expect(again.vehicle).toBeNull();
  expect(await db.select().from(vehicle)).toHaveLength(1);
});

it('refuses a short password and a malformed address without seeding anyone', async () => {
  await expect(seedOwner({ email: 'short@example.com', password: 'abc' })).rejects.toThrow(
    /at least/,
  );
  await expect(seedOwner({ email: 'not-an-address' })).rejects.toThrow(/not an email/);
  await expect(seedOwner({ email: 'two words@example.com' })).rejects.toThrow(/not an email/);
  expect(await personByEmail('short@example.com')).toBeUndefined();
});

/// Each backup boots a second database to read the copy back, which is slow beside the rest of the suite.
it('copies the database and reads the copy back', async () => {
  await db.insert(event).values({
    id: 'ev-1',
    key: 'ev-1',
    ident: 'cam-a',
    type: 'overspeed',
    severity: 2,
    occurredAt: new Date(),
    receivedAt: new Date(),
  });

  const target = join(folder, 'copy.tar.gz');
  expect(await backupTo(target)).toEqual({ target, vehicles: 1, events: 1 });
  /// Twice in a row: a backup that refuses to overwrite yesterday's is a cron job that stops
  /// working on the second day.
  expect(await backupTo(target)).toMatchObject({ events: 1 });
}, 30_000);

it("resets a password from the box and ends that person's sessions", async () => {
  await seedOwner({ email: 'reset@example.com' });
  const owner = (await db.select().from(user)).find((u) => u.email === 'reset@example.com');
  if (!owner) throw new Error('seed made no owner');
  await db
    .insert(session)
    .values({ tokenHash: 'h1', userId: owner.id, expiresAt: new Date(Date.now() + 60_000) });

  expect(await setPassword('nobody@example.com')).toEqual({
    ok: false,
    why: 'nobody signs in as nobody@example.com here',
  });
  expect((await setPassword('reset@example.com', 'short')).ok).toBe(false);

  const done = await setPassword('Reset@Example.com', 'a-long-enough-secret');
  expect(done).toEqual({ ok: true, password: 'a-long-enough-secret' });
  const after = (await db.select().from(user)).find((u) => u.id === owner.id);
  expect(await checkPassword('a-long-enough-secret', after?.passwordHash ?? '')).toBe(true);
  expect((await db.select().from(session)).filter((s) => s.userId === owner.id)).toHaveLength(0);

  /// Made up when not given, and long enough to pass its own rule.
  const made = await setPassword('reset@example.com');
  expect(made.ok && made.password.length >= 12).toBe(true);
});

/// A recompute given up stays given up until somebody asks again: the unit by any name it goes by,
/// a name two units share refused rather than guessed.
it('asks a recompute of a unit by its id, ident or name, and refuses a shared name', async () => {
  await db.insert(vehicle).values([
    { id: 'v-recompute', name: 'Van 12', ident: 'cam-recompute' },
    { id: 'v-twin-a', name: 'Twin', ident: 'cam-twin-a' },
    { id: 'v-twin-b', name: 'twin', ident: 'cam-twin-b' },
  ]);
  for (const word of ['v-recompute', 'cam-recompute', 'van 12']) {
    expect(await askRecompute(word)).toEqual({ ok: true, name: 'Van 12' });
  }
  const asked = await pendingReplays(['v-recompute']);
  expect(asked.get('v-recompute')?.from).toBe(new Date(0).toISOString());
  expect(await askRecompute('nobody')).toMatchObject({ ok: false });
  const shared = await askRecompute('TWIN');
  expect(shared).toMatchObject({ ok: false, why: expect.stringContaining('2 units') });
  expect(await pendingReplays(['v-twin-a', 'v-twin-b'])).toEqual(new Map());
});

it('leaves the owner of a deleted organization alone when it is run again', async () => {
  const asked = { email: 'kept@example.com' };
  expect((await seedOwner(asked)).password).not.toBeNull();
  const people = async () => (await db.select({ id: user.id }).from(user)).length;
  const before = await people();
  await acrossOrgs(() => db.update(organization).set({ deletedAt: new Date() }));
  try {
    expect(await seedOwner(asked)).toEqual({
      email: 'kept@example.com',
      password: null,
      vehicle: null,
    });
    expect(await people()).toBe(before);
    expect(await personByEmail('kept@example.com')).toBeUndefined();
  } finally {
    await acrossOrgs(() => db.update(organization).set({ deletedAt: null }));
  }
});
