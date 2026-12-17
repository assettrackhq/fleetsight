// An install serving several organisations names none of its own, so a code is collected with no
// organisation in scope until the approved row says whose key it is.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const ports = await import('../ports/index.js');
ports.install({ ...ports.deps(), org: undefined });

const { db } = await import('../db/client.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { apiKey, deviceLogin, organization, user } = await import('../db/schema.js');
const { collectDevice, startDevice } = await import('./device.js');

await acrossOrgs(() =>
  db.insert(organization).values([
    { id: 'acme', name: 'Acme' },
    { id: 'beta', name: 'Beta' },
  ]),
);
await withOrg('beta', () =>
  db
    .insert(user)
    .values({ id: 'u-beta', email: 'b@beta.example', role: 'viewer', passwordHash: 'x' }),
);

it('mints the key in the organisation that approved the code', async () => {
  const made = await startDevice({ client: 'cli', ip: '192.0.2.9' });
  await acrossOrgs(() =>
    db
      .update(deviceLogin)
      .set({ state: 'approved', orgId: 'beta', approverId: 'u-beta', keyName: 'laptop' })
      .where(eq(deviceLogin.userCode, made.userCode)),
  );

  const got = await collectDevice(made.deviceCode);
  expect(got.state).toBe('minted');
  if (got.state !== 'minted') return;
  expect(got.org).toBe('beta');
  const keys = await withOrg('beta', () =>
    db.select().from(apiKey).where(eq(apiKey.id, got.key.id)),
  );
  expect(keys.map((k) => k.orgId)).toEqual(['beta']);
  const login = await withOrg('beta', () =>
    db.select().from(deviceLogin).where(eq(deviceLogin.id, got.login.id)),
  );
  expect(login[0]?.keyId).toBe(got.key.id);
});
