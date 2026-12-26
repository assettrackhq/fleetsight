import { eq } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';

process.env.FS_GATEWAY_URL = 'http://gateway.test';

const { limits } = await import('../../config/limits.js');
const { db } = await import('../../db/client.js');
const { driver, driverAssignment, unitCommand, user, vehicle } = await import('../../db/schema.js');
const { dispatchCommands, enqueueCommand, listCommands } = await import('./index.js');

await db.insert(vehicle).values([
  { id: 'veh1', ident: 'cam-1', name: 'Van Alpha', connected: true },
  { id: 'veh2', ident: 'cam-2', name: 'Van Beta', connected: false },
  { id: 'veh3', ident: 'cam-3', name: 'Van Gamma', connected: false },
]);
await db.insert(driver).values({ id: 'cmd-driver', name: 'Command Driver' });
await db.insert(driverAssignment).values({
  id: 'cmd-driver-assignment',
  driverId: 'cmd-driver',
  vehicleId: 'veh1',
  beganAt: new Date(Date.now() - 60_000),
  source: 'manual',
});

type Answer = Response | null;
const asked: Array<{ url: string; body: Record<string, unknown> }> = [];
let gateway: (url: string) => Answer = () => null;

global.fetch = (async (...args: Parameters<typeof fetch>) => {
  const [input, init] = args;
  const url = String(input);
  asked.push({
    url,
    body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
  });
  const made = gateway(url);
  if (!made) throw new Error('gateway unreachable');
  return made;
}) as typeof fetch;

const all = { offset: 0, limit: 50 };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(async () => {
  await db.delete(unitCommand);
  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'veh1'));
  await db.update(vehicle).set({ connected: false }).where(eq(vehicle.id, 'veh2'));
  asked.length = 0;
  gateway = () => null;
});

it('sends a command to a connected unit and keeps its answer', async () => {
  gateway = () => json({ text: 'INI:ok', rttMs: 140 });

  const made = await enqueueCommand(
    'veh1',
    {
      name: 'output.set',
      properties: { index: 1, on: true },
    },
    null,
  );
  expect(made).toMatchObject({ state: 'answered', reply: 'INI:ok', attempts: 0, rttMs: 140 });
  expect(asked).toHaveLength(1);
  expect(asked[0]!.url).toBe('http://gateway.test/v1/devices/cam-1/command');
  expect(asked[0]!.body).toEqual({
    name: 'output.set',
    properties: { index: 1, on: true },
  });
});

it('keeps a command queued for an offline unit until dispatch delivers it', async () => {
  const made = await enqueueCommand('veh2', { name: 'reboot' }, null);
  expect(made?.state).toBe('queued');
  expect(asked).toHaveLength(0);

  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'veh2'));
  gateway = () => json({ text: 'ok' });
  const done = await dispatchCommands();
  expect(done.sent).toBe(1);
  const [after] = (await listCommands('veh2', all)).commands;
  expect(after).toMatchObject({ state: 'answered', reply: 'ok' });
});

it('leaves a command queued when the unit is not connected', async () => {
  gateway = () => json({ error: 'not connected', code: 'not_connected' }, 409);

  const made = await enqueueCommand('veh1', { name: 'reboot' }, null);
  expect(made).toMatchObject({ state: 'queued', attempts: 0, sentAt: null });
});

it('fails a command the unit refuses as unsupported', async () => {
  gateway = () => json({ error: 'unsupported command', code: 'unsupported' }, 409);

  const made = await enqueueCommand('veh1', { name: 'custom', properties: { text: 'AT+X' } }, null);
  expect(made).toMatchObject({ state: 'failed', error: 'unsupported command' });
});

it('fails a command the device refuses without sending it again', async () => {
  gateway = () => json({ error: 'device: refused', code: 'refused' }, 409);
  const made = await enqueueCommand('veh1', { name: 'reboot' }, null);
  expect(made).toMatchObject({ state: 'failed', attempts: 0, error: 'device: refused' });
  await dispatchCommands();
  expect(asked).toHaveLength(1);
});

it('fails a command after the configured attempts without an answer', async () => {
  gateway = () => json({ error: 'no answer', code: 'no_answer' }, 504);

  const first = await enqueueCommand('veh1', { name: 'position.request' }, null);
  expect(first).toMatchObject({ state: 'queued', attempts: 1 });

  await dispatchCommands();
  expect((await listCommands('veh1', all)).commands[0]).toMatchObject({
    state: 'queued',
    attempts: 2,
  });

  await dispatchCommands();
  expect((await listCommands('veh1', all)).commands[0]).toMatchObject({
    state: 'failed',
    attempts: 3,
    error: 'No answer after 3 tries',
  });
});

it('keeps a command for as long as the unit stays away and sends it when it connects', async () => {
  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const made = await enqueueCommand('veh2', { name: 'reboot' }, null, monthAgo);
  expect(made).toMatchObject({ state: 'queued', expiresAt: null });
  await dispatchCommands();
  expect((await listCommands('veh2', all)).commands[0]?.state).toBe('queued');

  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'veh2'));
  gateway = () => json({ text: 'ok' });
  await dispatchCommands();
  expect((await listCommands('veh2', all)).commands[0]?.state).toBe('answered');
});

it('delivers two commands for one unit in order, one per sweep', async () => {
  await enqueueCommand('veh2', { name: 'reboot' }, null);
  await enqueueCommand('veh2', { name: 'position.request' }, null);
  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'veh2'));
  gateway = () => json({ text: 'ok' });

  await dispatchCommands();
  expect(asked).toHaveLength(1);
  expect(asked[0]!.body.name).toBe('reboot');
  expect((await listCommands('veh2', all)).commands.map((one) => one.state)).toEqual([
    'queued',
    'answered',
  ]);

  await dispatchCommands();
  expect(asked).toHaveLength(2);
  expect(asked[1]!.body.name).toBe('position.request');
  expect((await listCommands('veh2', all)).commands.map((one) => one.state)).toEqual([
    'answered',
    'answered',
  ]);
});

it('keeps who sent a command after the person is gone, and pages newest first', async () => {
  await db
    .insert(user)
    .values({ id: 'cmd-u', email: 'cmd@example.com', name: 'Ada', passwordHash: 'x' });
  const earlier = new Date(Date.now() - 60_000);
  await enqueueCommand('veh2', { name: 'reboot' }, { id: 'cmd-u', name: 'Ada' }, earlier);
  await enqueueCommand('veh2', { name: 'position.request' }, null);
  await db.delete(user).where(eq(user.id, 'cmd-u'));
  const first = await listCommands('veh2', { offset: 0, limit: 1 });
  expect(first.total).toBe(2);
  expect(first.commands).toEqual([
    expect.objectContaining({ name: 'position.request', askedBy: null }),
  ]);
  const second = await listCommands('veh2', { offset: 1, limit: 1 });
  expect(second.commands).toEqual([expect.objectContaining({ name: 'reboot', askedBy: 'Ada' })]);
});

it('keeps only one of two switches of one output asked at once', async () => {
  const set = (on: boolean) =>
    enqueueCommand('veh3', { name: 'output.set', properties: { index: 2, on } }, null);
  await Promise.all([set(true), set(false)]);
  const states = (await listCommands('veh3', all)).commands.map((one) => one.state).sort();
  expect(states).toEqual(['cancelled', 'queued']);
});

it('keeps terminal response evidence without inventing device reply text', async () => {
  gateway = () =>
    json({
      rttMs: 12,
      terminalResponse: 'answered',
      driverAction: 'not_reported',
    });
  const made = await enqueueCommand(
    'veh1',
    {
      name: 'device.message',
      properties: { text: 'Exact display text', driverId: 'cmd-driver' },
    },
    null,
  );
  expect(made).toMatchObject({ state: 'answered', reply: null, rttMs: 12 });
  expect(asked[0]?.url).toBe('http://gateway.test/v1/devices/cam-1/command');
  expect(asked[0]?.body).toEqual({
    name: 'device.message',
    properties: { text: 'Exact display text' },
  });
});

it('refuses a transport boolean as terminal evidence and never sends a settled failure again', async () => {
  gateway = () => json({ state: 'sent' });
  const made = await enqueueCommand(
    'veh1',
    {
      name: 'device.message',
      properties: { text: 'Uncorroborated', driverId: 'cmd-driver' },
    },
    null,
  );
  expect(made).toMatchObject({
    state: 'failed',
    error: 'gateway: missing terminal-response evidence',
  });
  const before = asked.length;
  for (let sweep = 0; sweep < 2; sweep += 1) {
    await expect(dispatchCommands()).resolves.toEqual({ sent: 0, failed: 0 });
    expect(asked).toHaveLength(before);
  }
  expect(
    made && (await listCommands('veh1', all)).commands.find((one) => one.id === made.id),
  ).toMatchObject({
    state: 'failed',
    error: 'gateway: missing terminal-response evidence',
  });
});

it('never recounts settled failures or crowds genuine stuck work out of a sweep', async () => {
  const now = new Date();
  const sentAt = new Date(now.getTime() - 2 * limits.commands.stuckAfter);
  const attempts = new Array(limits.commands.perRun).fill(1).map((_, index) => ({
    id: `settled-${index}`,
    vehicleId: 'veh1',
    name: 'position.request' as const,
    properties: {},
    state: 'failed' as const,
    error: `gateway exact refusal ${index}`,
    sentAt,
    createdAt: now,
  }));
  await db.insert(unitCommand).values(attempts);
  const [stuck] = await db
    .insert(unitCommand)
    .values({
      id: 'stuck-command',
      vehicleId: 'veh1',
      name: 'position.request',
      properties: {},
      state: 'sent',
      sentAt,
      createdAt: now,
    })
    .returning({ id: unitCommand.id });
  gateway = () => json({ error: 'device: exact stuck refusal', code: 'refused' }, 409);
  await expect(dispatchCommands(now)).resolves.toEqual({ sent: 1, failed: 1 });
  await expect(dispatchCommands(now)).resolves.toEqual({ sent: 0, failed: 0 });
  expect(asked).toHaveLength(1);
  expect(
    await db.query.unitCommand.findFirst({ where: (row, { eq }) => eq(row.id, stuck!.id) }),
  ).toMatchObject({ state: 'failed', error: 'device: exact stuck refusal' });
});

it('keeps a switch cancelled when a newer one overtakes it on its way', async () => {
  let release!: (answer: Response) => void;
  gateway = () => new Promise<Response>((done) => (release = done)) as unknown as Response;
  const set = (on: boolean) =>
    enqueueCommand('veh1', { name: 'output.set', properties: { index: 3, on } }, null);
  const first = set(true);
  await new Promise((done) => setTimeout(done, 50));
  const slow = release;
  gateway = () => json({ text: 'ok' });
  await set(false);
  slow(json({ error: 'gone', code: 'not_connected' }, 409));
  expect((await first)?.state).toBe('cancelled');
  const states = (await listCommands('veh1', all)).commands.map((one) => one.state).sort();
  expect(states).toEqual(['answered', 'cancelled']);
});
