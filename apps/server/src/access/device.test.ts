// The terminal's side of `fleetsight login`: a collected code is one transaction, and starting one
// is rationed per address.
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const broken = vi.hoisted(() => ({ mint: false }));
vi.mock('./apikey.js', async (original) => {
  const real = await original<typeof import('./apikey.js')>();
  return {
    ...real,
    createApiKey: (...args: Parameters<typeof real.createApiKey>) => {
      if (broken.mint) throw new Error('the key store is gone');
      return real.createApiKey(...args);
    },
  };
});

const { db } = await import('../db/client.js');
const { acrossOrgs, currentOrg } = await import('../db/org.js');
const { deviceLogin, user } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { collectDevice, startDevice, startWait } = await import('./device.js');

it('leaves an approved code collectable when the key cannot be minted', async () => {
  await db
    .insert(user)
    .values({ id: 'u-ap', email: 'ap@example.com', role: 'viewer', passwordHash: 'x' });
  const made = await startDevice({ client: 'cli', ip: '192.0.2.1' });
  await acrossOrgs(() =>
    db
      .update(deviceLogin)
      .set({
        state: 'approved',
        orgId: currentOrg(),
        approverId: 'u-ap',
        keyName: 'laptop',
      })
      .where(eq(deviceLogin.userCode, made.userCode)),
  );

  broken.mint = true;
  await expect(collectDevice(made.deviceCode)).rejects.toThrow('key store');
  broken.mint = false;

  const row = (
    await acrossOrgs(() =>
      db.select().from(deviceLogin).where(eq(deviceLogin.userCode, made.userCode)),
    )
  )[0];
  expect(row?.state).toBe('approved');
  const got = await collectDevice(made.deviceCode);
  expect(got.state).toBe('minted');
  const row2 = (
    await acrossOrgs(() =>
      db.select().from(deviceLogin).where(eq(deviceLogin.userCode, made.userCode)),
    )
  )[0];
  expect(row2).toMatchObject({ state: 'used', keyId: expect.any(String) });
});

it('makes an address wait once it has started more sign-ins than the window allows', async () => {
  const ip = '192.0.2.77';
  for (let n = 0; n < limits.access.deviceStarts; n += 1) expect(await startWait(ip)).toBe(0);
  expect(await startWait(ip)).toBeGreaterThan(0);
  expect(await startWait('192.0.2.78')).toBe(0);
});
