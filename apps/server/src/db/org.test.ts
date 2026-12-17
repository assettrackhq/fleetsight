// An install that serves several organisations has none of its own: every row written has to take
// the organisation of whoever the request runs for, and a write nobody named one for is refused.

import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const ports = await import('../ports/index.js');
ports.install({ ...ports.deps(), org: undefined });

const { db } = await import('./client.js');
const { acrossOrgs, withOrg } = await import('./org.js');
const { apiKey, audit, organization, pushSubscription, savedReport, session, setting, user } =
  await import('./schema.js');
const { hashPassword } = await import('../auth/password.js');
const { eachOrg } = await import('../domain/core/index.js');
const { buildApp } = await import('../app.js');

const app = buildApp(ports.deps());
const PASSWORD = 'correct horse battery staple';

await acrossOrgs(() =>
  db.insert(organization).values([
    { id: 'acme', name: 'Acme' },
    { id: 'beta', name: 'Beta' },
  ]),
);
const HASH = await hashPassword(PASSWORD);
await withOrg('acme', () =>
  db.insert(user).values({
    id: 'u-acme',
    email: 'owner@acme.example',
    name: 'Owner',
    role: 'owner',
    passwordHash: HASH,
  }),
);

it('refuses a row written for no organisation', async () => {
  await expect(
    db.insert(user).values({
      id: 'u-nobody',
      email: 'nobody@example.com',
      name: 'Nobody',
      role: 'viewer',
      passwordHash: 'x',
    }),
  ).rejects.toThrow('no organisation');
});

it("writes what a signed-in person does as their organisation's", async () => {
  const signedIn = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@acme.example', password: PASSWORD }),
  });
  expect(signedIn.status).toBe(200);
  const cookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? '';

  /// A key minted through the device flow: the approval and the mint are both the signed-in
  /// person's writes.
  const json = { 'content-type': 'application/json' };
  const started = (await (
    await app.request('/v1/device', { method: 'POST', headers: json, body: '{}' })
  ).json()) as { deviceCode: string; userCode: string };
  const approved = await app.request(`/v1/device/${started.userCode}/approve`, {
    method: 'POST',
    headers: { ...json, cookie },
    body: JSON.stringify({ name: 'Agent' }),
  });
  expect(approved.status).toBe(200);
  const minted = await app.request('/v1/device/token', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ deviceCode: started.deviceCode }),
  });
  expect(minted.status).toBe(200);

  const orgs = async (table: typeof session | typeof apiKey | typeof audit) =>
    new Set(
      (await acrossOrgs(() => db.select({ org: table.orgId }).from(table))).map((r) => r.org),
    );
  expect(await orgs(session)).toEqual(new Set(['acme']));
  expect(await orgs(apiKey)).toEqual(new Set(['acme']));
  expect(await orgs(audit)).toEqual(new Set(['acme']));

  const { id, secret } = (await minted.json()) as { id: string; secret: string };
  await acrossOrgs(() => db.update(apiKey).set({ orgId: 'beta' }));
  const mixed = await app.request(`/v1/keys/${id}`, {
    method: 'DELETE',
    headers: { cookie, authorization: `Bearer ${secret}` },
  });
  expect(mixed.status).toBe(401);
  expect(await mixed.json()).toEqual({
    error: 'a key cannot use this route: speak MCP at /v1/mcp',
  });
  const [kept] = await acrossOrgs(() =>
    db.select({ revokedAt: apiKey.revokedAt }).from(apiKey).where(eq(apiKey.id, id)),
  );
  expect(kept?.revokedAt).toBeNull();
});

it('runs work nobody asked for once in every organisation', async () => {
  const seen: string[] = [];
  const { currentOrg } = await import('./org.js');
  await eachOrg(async () => {
    seen.push(currentOrg());
  });
  expect(seen).toEqual(['acme', 'beta', 'fleetsight-core']);
});

it('runs the other organisations when one fails, then reports the failure', async () => {
  const seen: string[] = [];
  const { currentOrg } = await import('./org.js');
  await expect(
    eachOrg(async () => {
      seen.push(currentOrg());
      if (currentOrg() === 'acme') throw new Error('acme broke');
    }),
  ).rejects.toThrow('acme broke');
  expect(seen).toEqual(['acme', 'beta', 'fleetsight-core']);
});

it('keeps the names one organisation uses apart from the same names in another', async () => {
  const save = (value: string) =>
    db
      .insert(setting)
      .values({ key: 'installName', value })
      .onConflictDoUpdate({ target: [setting.orgId, setting.key], set: { value } });
  await withOrg('acme', () => save('first'));
  await withOrg('beta', () => save('beta'));
  await withOrg('acme', () => save('acme'));
  const names = await acrossOrgs(() =>
    db
      .select({ org: setting.orgId, value: setting.value })
      .from(setting)
      .where(eq(setting.key, 'installName')),
  );
  expect(names.filter((r) => r.org !== 'fleetsight-core')).toEqual(
    expect.arrayContaining([
      { org: 'acme', value: 'acme' },
      { org: 'beta', value: 'beta' },
    ]),
  );

  const starter = () =>
    db.insert(savedReport).values({ id: 'starter', name: 'Starter', query: {} as never });
  await withOrg('acme', starter);
  await withOrg('beta', starter);
  await expect(withOrg('acme', starter)).rejects.toThrow();
});

it('moves a browser that subscribes again to the organisation of whoever it now belongs to', async () => {
  const { savePushEndpoint } = await import('../domain/events/index.js');
  await withOrg('beta', () =>
    db.insert(user).values({
      id: 'u-beta',
      email: 'b@beta.example',
      name: 'B',
      role: 'owner',
      passwordHash: 'x',
    }),
  );
  await withOrg('acme', () => savePushEndpoint('u-acme', 'https://push.example/one'));
  await withOrg('beta', () => savePushEndpoint('u-beta', 'https://push.example/one'));
  expect(
    await acrossOrgs(() =>
      db
        .select({ org: pushSubscription.orgId, user: pushSubscription.userId })
        .from(pushSubscription),
    ),
  ).toEqual([{ org: 'beta', user: 'u-beta' }]);
});

it('keeps a browser it takes over as the newest, however long ago the first person subscribed it', async () => {
  const { savePushEndpoint } = await import('../domain/events/index.js');
  const { limits } = await import('../config/limits.js');
  await withOrg('acme', () =>
    db.insert(pushSubscription).values({
      endpoint: 'https://push.example/taken',
      userId: 'u-acme',
      createdAt: new Date(0),
    }),
  );
  for (let i = 0; i < limits.push.mostPerPerson; i += 1)
    await withOrg('beta', () => savePushEndpoint('u-beta', `https://push.example/b-${i}`));
  await withOrg('beta', () => savePushEndpoint('u-beta', 'https://push.example/taken'));
  const held = await acrossOrgs(() =>
    db
      .select({ endpoint: pushSubscription.endpoint })
      .from(pushSubscription)
      .where(eq(pushSubscription.userId, 'u-beta')),
  );
  expect(held.map((row) => row.endpoint)).toContain('https://push.example/taken');
  expect(held).toHaveLength(limits.push.mostPerPerson);
});

it('puts back the batches every organisation had set aside when the CLI asks', async () => {
  const { batchQueue } = await import('./schema.js');
  const { retryIntake } = await import('../cli/commands.js');
  for (const org of ['acme', 'beta'])
    await withOrg(org, () =>
      db.insert(batchQueue).values({ batch: {}, tries: 5, failedAt: new Date(), error: 'x' }),
    );
  expect(await retryIntake()).toBe(2);
});
