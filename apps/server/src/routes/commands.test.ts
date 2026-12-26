// The command routes through buildApp(), so the drift check holds every answer to the contract:
// who may send which command, the history, withdrawing a queued one, and the audit rows.

import { and, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const { audit, unitCommand, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const person = (id: string, role: User['role']): User => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role,
  firstName: '',
  lastName: '',
  passwordHash: HASH,
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db
  .insert(user)
  .values([person('owner', 'owner'), person('operator', 'operator'), person('viewer', 'viewer')]);
await db.insert(vehicle).values({ id: 'trk', ident: '356307042441013', name: 'Truck' });

const app = buildApp(deps());
async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const asOwner = await signIn('owner');
const asOperator = await signIn('operator');
const asViewer = await signIn('viewer');
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;
const output = (index: number, on: boolean) => ({ name: 'output.set', properties: { index, on } });

it('lets each role send only the commands its actions cover', async () => {
  const viewer = await call('POST', '/v1/vehicles/trk/commands', asViewer, { name: 'reboot' });
  expect(viewer.status).toBe(403);
  expect(await errorOf(viewer)).toBe('not allowed: unit.control');

  const immobilise = await call('POST', '/v1/vehicles/trk/commands', asOperator, output(1, true));
  expect(immobilise.status).toBe(403);
  expect(await errorOf(immobilise)).toBe('not allowed: unit.output');

  const reboot = await call('POST', '/v1/vehicles/trk/commands', asOperator, { name: 'reboot' });
  expect(reboot.status).toBe(201);
  expect(await reboot.json()).toMatchObject({
    name: 'reboot',
    state: 'queued',
    askedBy: 'operator',
  });

  const owner = await call('POST', '/v1/vehicles/trk/commands', asOwner, output(1, true));
  expect(owner.status).toBe(201);

  const rows = await db.select().from(audit).where(eq(audit.action, 'unit.command'));
  expect(rows.map((row) => [row.actorName, (row.detail as { name: string }).name])).toEqual(
    expect.arrayContaining([
      ['operator', 'reboot'],
      ['owner', 'output.set'],
    ]),
  );
});

it('refuses a body the contract does not describe and a unit that is not there', async () => {
  const bad = await call('POST', '/v1/vehicles/trk/commands', asOwner, output(9, true));
  expect(bad.status).toBe(400);
  const none = await call('POST', '/v1/vehicles/nope/commands', asOwner, { name: 'reboot' });
  expect(none.status).toBe(404);
  expect((await call('GET', '/v1/vehicles/nope/commands', asViewer)).status).toBe(404);
});

it('keeps only the newest switch of an output while both wait', async () => {
  const first = (await (
    await call('POST', '/v1/vehicles/trk/commands', asOwner, output(2, true))
  ).json()) as { id: string };
  const other = (await (
    await call('POST', '/v1/vehicles/trk/commands', asOwner, output(3, true))
  ).json()) as { id: string };
  await call('POST', '/v1/vehicles/trk/commands', asOwner, output(2, false));

  const stateOf = async (id: string) =>
    (await db.select().from(unitCommand).where(eq(unitCommand.id, id)))[0]?.state;
  expect(await stateOf(first.id)).toBe('cancelled');
  expect(await stateOf(other.id)).toBe('queued');
});

it('withdraws a queued command once, and pages the history for any role', async () => {
  const made = (await (
    await call('POST', '/v1/vehicles/trk/commands', asOperator, { name: 'position.request' })
  ).json()) as { id: string };

  expect((await call('POST', `/v1/vehicles/trk/commands/${made.id}/cancel`, asViewer)).status).toBe(
    403,
  );
  const cancelled = await call('POST', `/v1/vehicles/trk/commands/${made.id}/cancel`, asOperator);
  expect(cancelled.status).toBe(200);
  expect(await cancelled.json()).toMatchObject({
    id: made.id,
    state: 'cancelled',
    removedBy: 'operator',
    error: null,
  });
  const again = await call('POST', `/v1/vehicles/trk/commands/${made.id}/cancel`, asOperator);
  expect(again.status).toBe(409);
  expect((await call('POST', '/v1/vehicles/trk/commands/nope/cancel', asOperator)).status).toBe(
    404,
  );
  const logged = await db
    .select()
    .from(audit)
    .where(and(eq(audit.action, 'unit.command.cancel'), eq(audit.target, 'trk')));
  expect(logged).toHaveLength(1);

  const page = await call('GET', '/v1/vehicles/trk/commands?pageSize=2', asViewer);
  expect(page.status).toBe(200);
  const body = (await page.json()) as {
    commands: { state: string; createdAt: string }[];
    waiting: { id: string; createdAt: string }[];
    waitingLimit: number;
    total: number;
  };
  expect(body.commands).toHaveLength(2);
  expect(body.commands.map((one) => one.state)).toEqual(['queued', 'queued']);
  expect(body.commands[0]!.createdAt > body.commands[1]!.createdAt).toBe(true);
  expect(body.waiting.length).toBeGreaterThan(2);
  expect(body.waiting.map((one) => one.createdAt)).toEqual(
    body.waiting.map((one) => one.createdAt).sort(),
  );
  expect(body.waiting.some((one) => one.id === made.id)).toBe(false);
  expect(body.waitingLimit).toBe(10);
  expect(body.total).toBeGreaterThan(2);
});

it("refuses an operator withdrawing an owner's output switch", async () => {
  const made = (await (
    await call('POST', '/v1/vehicles/trk/commands', asOwner, output(4, true))
  ).json()) as { id: string };
  const refused = await call('POST', `/v1/vehicles/trk/commands/${made.id}/cancel`, asOperator);
  expect(refused.status).toBe(403);
  expect(await errorOf(refused)).toBe('not allowed: unit.output');
  const own = await call('POST', `/v1/vehicles/trk/commands/${made.id}/cancel`, asOwner);
  expect(own.status).toBe(200);
});

it('takes a direct command through the same queue, with its audit under the sender', async () => {
  await db.insert(vehicle).values({ id: 'full', ident: '356307042441021', name: 'Full truck' });
  const send = async (cookie: string) =>
    (await (
      await call('POST', '/v1/vehicles/full/commands', cookie, { name: 'reboot' })
    ).json()) as { id: string };
  const first = await send(asOwner);
  for (let index = 0; index < 10; index += 1) await send(asOperator);

  const page = await call('GET', '/v1/vehicles/full/commands', asViewer);
  const body = (await page.json()) as {
    commands: { id: string; state: string; error: string | null }[];
    waiting: unknown[];
  };
  expect(body.waiting).toHaveLength(10);
  expect(body.commands.at(-1)).toMatchObject({
    id: first.id,
    state: 'cancelled',
    error: 'queue full',
  });
  const dropped = await db.select().from(audit).where(eq(audit.action, 'unit.command.dropped'));
  expect(dropped).toEqual([
    expect.objectContaining({
      actorId: 'operator',
      target: 'full',
      detail: expect.objectContaining({ commandId: first.id, askedBy: 'owner' }),
    }),
  ]);
});

it('fails at once what the unit never takes, and leaves a full queue as it was', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'camera', ident: '356307042441039', name: 'Camera truck', protocol: 'jt808' });
  await db.delete(audit).where(eq(audit.action, 'unit.command.dropped'));
  for (let index = 0; index < 10; index += 1)
    await call('POST', '/v1/vehicles/camera/commands', asOwner, { name: 'reboot' });
  const waiting = async () => {
    const page = await call('GET', '/v1/vehicles/camera/commands', asOwner);
    return ((await page.json()) as { waiting: { id: string }[] }).waiting.map((one) => one.id);
  };
  const before = await waiting();
  expect(before).toHaveLength(10);

  const sent = await call('POST', '/v1/vehicles/camera/commands', asOwner, output(1, true));
  expect(sent.status).toBe(201);
  expect(await sent.json()).toMatchObject({
    state: 'failed',
    attempts: 0,
    error: 'the unit speaks jt808, which does not take output.set',
  });
  expect(await waiting()).toEqual(before);
  expect(await db.select().from(audit).where(eq(audit.action, 'unit.command.dropped'))).toEqual([]);
});
