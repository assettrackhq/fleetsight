import { eq, inArray } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';

process.env.FS_GATEWAY_URL = 'http://gateway.test';

const { limits } = await import('../../config/limits.js');
const { db } = await import('../../db/client.js');
const { audit, driver, driverAssignment, unitCommand, unitGroup, unitGroupMember, user, vehicle } =
  await import('../../db/schema.js');
const { cancelCommand, dispatchCommands, enqueueCommand, listCommands, runTemplate, saveTemplate } =
  await import('./index.js');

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
  await db.delete(audit);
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

await db
  .insert(user)
  .values({ id: 'queue-ada', email: 'queue-ada@example.com', name: 'Ada', passwordHash: 'x' });
const ADA = { id: 'queue-ada', name: 'Ada', ip: '192.0.2.7' };
const waitingOf = async (vehicleId: string) => (await listCommands(vehicleId, all)).waiting;
const drops = () => db.select().from(audit).where(eq(audit.action, 'unit.command.dropped'));
/// `count` commands waiting for a unit, oldest first, each a second younger than the one before.
async function backlog(vehicleId: string, count: number, tag = vehicleId): Promise<string[]> {
  const rows = Array.from({ length: count }, (_, index) => ({
    id: `${tag}-${index}`,
    vehicleId,
    name: 'reboot' as const,
    state: 'queued' as const,
    askedByName: 'Grace',
    createdAt: new Date(Date.now() - (count - index) * 1000),
  }));
  await db.insert(unitCommand).values(rows);
  return rows.map((row) => row.id);
}

it('lists what expired before with its date and never sends it', async () => {
  const expiresAt = new Date('2026-12-01T08:00:00Z');
  await db.insert(unitCommand).values({
    id: 'old-expired',
    vehicleId: 'veh1',
    name: 'reboot',
    state: 'expired',
    expiresAt,
  });
  await dispatchCommands();
  expect(asked).toHaveLength(0);
  expect((await listCommands('veh1', all)).commands).toEqual([
    expect.objectContaining({ state: 'expired', expiresAt: expiresAt.toISOString() }),
  ]);
});

it('answers a send, a removal and the waiting list with the note only for who may read it', async () => {
  const note = { name: 'device.message', properties: { text: 'Gate 4', driverId: 'x' } } as const;
  const waiting = async (role?: 'owner' | 'viewer') =>
    (await listCommands('veh2', all, role)).waiting.map((one) => one.properties);
  const made = await enqueueCommand('veh2', note, { ...ADA, role: 'owner' });
  expect(made?.properties).toEqual({ text: 'Gate 4' });
  expect((await enqueueCommand('veh2', note, null))?.properties).toEqual({});
  expect(await waiting('owner')).toEqual([{ text: 'Gate 4' }, { text: 'Gate 4' }]);
  expect(await waiting('viewer')).toEqual([{}, {}]);
  expect(await waiting()).toEqual([{}, {}]);
  expect(await cancelCommand('veh2', made!.id, () => true, 'Ada', 'owner')).toMatchObject({
    properties: { text: 'Gate 4' },
  });
});

it('removes the oldest of ten for the eleventh and audits it under who sent that', async () => {
  const [oldest, ...rest] = await backlog('veh2', 10);
  const made = await enqueueCommand('veh2', { name: 'position.request' }, ADA);
  const { commands, waiting, waitingLimit } = await listCommands('veh2', all);
  expect(waitingLimit).toBe(10);
  expect(waiting.map((one) => one.id)).toEqual([...rest, made!.id]);
  expect(commands[0]?.id).toBe(made!.id);
  expect(commands.at(-1)).toMatchObject({
    id: oldest,
    state: 'cancelled',
    error: 'queue full',
    removedBy: null,
  });
  const logged = await drops();
  expect(logged).toHaveLength(1);
  expect(logged[0]).toMatchObject({
    actorId: 'queue-ada',
    actorName: 'Ada',
    actorKind: 'person',
    target: 'veh2',
    ip: '192.0.2.7',
    detail: {
      commandId: oldest,
      name: 'reboot',
      reason: 'queue full',
      askedBy: 'Grace',
      by: made!.id,
    },
  });
  expect(logged[0]!.detail).not.toHaveProperty('templateId');
});

it('trims a queue that was longer than the limit from before', async () => {
  await backlog('veh2', 13);
  await enqueueCommand('veh2', { name: 'reboot' }, ADA);
  expect(await waitingOf('veh2')).toHaveLength(10);
  expect(await drops()).toHaveLength(4);
});

it.each([9, 10])('never leaves more than ten when several send at once at %i', async (count) => {
  await backlog('veh2', count);
  const made = await Promise.all(
    Array.from({ length: 4 }, () => enqueueCommand('veh2', { name: 'reboot' }, ADA)),
  );
  const waiting = await waitingOf('veh2');
  expect(waiting).toHaveLength(10);
  expect(
    waiting
      .slice(-4)
      .map((one) => one.id)
      .sort(),
  ).toEqual(made.map((one) => one!.id).sort());
  expect(new Set(waiting.map((one) => one.createdAt)).size).toBe(10);
  expect(await drops()).toHaveLength(count - 6);
});

it('neither counts nor drops a command on its way', async () => {
  await db.insert(unitCommand).values({
    id: 'on-its-way',
    vehicleId: 'veh2',
    name: 'reboot',
    state: 'sent',
    sentAt: new Date(),
    // Newer than the backlog: counted by mistake, it would push the oldest of that out.
    createdAt: new Date(),
  });
  await backlog('veh2', 9);
  await enqueueCommand('veh2', { name: 'reboot' }, ADA);
  expect(await drops()).toHaveLength(0);
  await enqueueCommand('veh2', { name: 'reboot' }, ADA);
  expect((await drops()).map((row) => row.detail)).toEqual([
    expect.objectContaining({ commandId: 'veh2-0' }),
  ]);
  const onItsWay = (await listCommands('veh2', all)).commands.find((c) => c.id === 'on-its-way');
  expect(onItsWay?.state).toBe('sent');
});

it('replaces the same output in a full queue and drops nobody', async () => {
  await backlog('veh2', 9);
  const set = (on: boolean) =>
    enqueueCommand('veh2', { name: 'output.set', properties: { index: 1, on } }, ADA);
  const first = await set(true);
  const second = await set(false);
  const waiting = await waitingOf('veh2');
  expect(waiting).toHaveLength(10);
  expect(waiting.at(-1)?.id).toBe(second!.id);
  expect(await drops()).toHaveLength(0);
  const { commands } = await listCommands('veh2', all);
  expect(commands.find((one) => one.id === first!.id)).toMatchObject({
    state: 'cancelled',
    error: 'replaced by a newer switch of this output',
  });
});

it('leaves the queue and the audit as they were when the send fails', async () => {
  const before = await backlog('veh2', 10);
  await expect(
    enqueueCommand('veh2', { name: 'reboot' }, { id: 'nobody', name: 'Nobody' }),
  ).rejects.toThrow();
  expect((await waitingOf('veh2')).map((one) => one.id)).toEqual(before);
  expect(await drops()).toHaveLength(0);
});

it('puts a send to a connected unit behind what waits and never sends two at once', async () => {
  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'veh2'));
  const [first, second] = await backlog('veh2', 2);
  let release!: (answer: Response) => void;
  gateway = () => new Promise<Response>((done) => (release = done)) as unknown as Response;

  const made = await enqueueCommand('veh2', { name: 'position.request' }, ADA);
  expect(made?.state).toBe('queued');
  expect(asked).toHaveLength(0);

  const sweep = dispatchCommands();
  await new Promise((done) => setTimeout(done, 50));
  await dispatchCommands();
  expect((await enqueueCommand('veh2', { name: 'reboot' }, ADA))?.state).toBe('queued');
  expect(asked).toHaveLength(1);
  const stateOf = async (id: string) =>
    (await listCommands('veh2', all)).commands.find((one) => one.id === id)?.state;
  expect(await stateOf(first!)).toBe('sent');
  expect(await stateOf(second!)).toBe('queued');

  release(json({ text: 'ok' }));
  await sweep;
  gateway = () => json({ text: 'ok' });
  for (let index = 0; index < 3; index += 1) await dispatchCommands();
  expect(asked.map((one) => one.body.name)).toEqual([
    'reboot',
    'reboot',
    'position.request',
    'reboot',
  ]);
});

it('reaches the other units although one never takes its commands', async () => {
  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'veh2'));
  await backlog('veh2', limits.commands.perRun + 1);
  await backlog('veh1', 1);
  gateway = (url) =>
    url.includes('cam-2')
      ? json({ error: 'not connected', code: 'not_connected' }, 409)
      : json({ text: 'ok' });
  await dispatchCommands();
  expect((await listCommands('veh1', all)).commands[0]?.state).toBe('answered');
  expect(asked).toHaveLength(2);
});

it('says why a command failed when its last attempt was lost without a word', async () => {
  await db.insert(unitCommand).values({
    id: 'lost',
    vehicleId: 'veh2',
    name: 'reboot',
    state: 'sent',
    attempts: limits.commands.attempts - 1,
    sentAt: new Date(Date.now() - 2 * limits.commands.stuckAfter),
  });
  await expect(dispatchCommands()).resolves.toEqual({ sent: 0, failed: 1 });
  expect((await listCommands('veh2', all)).commands[0]).toMatchObject({
    state: 'failed',
    error: 'No answer after 3 tries',
  });
});

it('sends a template to a group and drops only in the unit that is full', async () => {
  await db
    .update(vehicle)
    .set({ protocol: 'teltonika', model: 'FMB920', connected: false })
    .where(inArray(vehicle.id, ['veh1', 'veh2']));
  await db.insert(unitGroup).values({ id: 'queue-group', name: 'Vans' });
  await db.insert(unitGroupMember).values([
    { groupId: 'queue-group', unitId: 'veh1' },
    { groupId: 'queue-group', unitId: 'veh2' },
  ]);
  const actor = { ...ADA, role: 'owner' as const };
  const template = await saveTemplate(
    { name: 'reboot', protocol: 'teltonika', profile: 'FMB920', templateName: 'Restart' },
    actor,
  );
  const [oldest] = await backlog('veh2', 10);
  await backlog('veh1', 3);
  const send = () => runTemplate(template.id, { kind: 'group', groupId: 'queue-group' }, 1, actor);
  await send();
  expect(await waitingOf('veh1')).toHaveLength(4);
  const full = await waitingOf('veh2');
  expect(full).toHaveLength(10);
  expect(full.at(-1)).toMatchObject({
    askedBy: 'Ada',
    template: { id: template.id, name: 'Restart' },
    group: { id: 'queue-group', name: 'Vans' },
  });
  expect((await drops()).map((row) => [row.target, row.detail])).toEqual([
    ['veh2', expect.objectContaining({ commandId: oldest })],
  ]);

  // The command from the template is the one pushed out now, and its audit row says so.
  await db.delete(audit);
  await db.delete(unitCommand).where(eq(unitCommand.askedByName, 'Grace'));
  await backlog('veh2', 9, 'later');
  await db
    .update(unitCommand)
    .set({ createdAt: new Date(0) })
    .where(eq(unitCommand.id, full.at(-1)!.id));
  await enqueueCommand('veh2', { name: 'reboot' }, ADA);
  expect((await drops())[0]?.detail).toMatchObject({
    commandId: full.at(-1)!.id,
    templateId: template.id,
    templateName: 'Restart',
  });

  await db.delete(unitGroup).where(eq(unitGroup.id, 'queue-group'));
  const own = (await waitingOf('veh1')).find((one) => one.template);
  expect(own).toMatchObject({ template: { name: 'Restart' }, group: null });
  const removed = await cancelCommand('veh1', own!.id, () => true, 'Grace');
  expect(removed).toMatchObject({ state: 'cancelled', removedBy: 'Grace', error: null });
});

it('spends a try when the gateway does not answer in time, for the command may have gone out', async () => {
  gateway = () => {
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  };
  const made = await enqueueCommand('veh1', { name: 'reboot' }, ADA);
  expect(made).toMatchObject({ state: 'queued', attempts: 1 });
  await dispatchCommands();
  await dispatchCommands();
  await dispatchCommands();
  expect(asked).toHaveLength(3);
  expect((await listCommands('veh1', all)).commands[0]).toMatchObject({
    state: 'failed',
    attempts: 3,
    error: 'No answer after 3 tries',
  });
});

it('spends a try when the connection breaks after the request went out', async () => {
  gateway = () => {
    throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
  };
  const made = await enqueueCommand('veh1', { name: 'reboot' }, ADA);
  expect(made).toMatchObject({ state: 'queued', attempts: 1 });
});

it('spends no try on a gateway that refuses the connection', async () => {
  gateway = () => {
    throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
  };
  await enqueueCommand('veh1', { name: 'reboot' }, ADA);
  for (let sweep = 0; sweep < 4; sweep += 1) await dispatchCommands();
  expect((await listCommands('veh1', all)).commands[0]).toMatchObject({
    state: 'queued',
    attempts: 0,
    error: null,
  });
});

/// `perRun` connected units of one protocol with an old command each, as many as one sweep takes.
async function crowd(tag: string, protocol: 'n9m' | null): Promise<string[]> {
  const ids = Array.from({ length: limits.commands.perRun }, (_, index) => `${tag}-${index}`);
  await db
    .insert(vehicle)
    .values(ids.map((id) => ({ id, ident: id, name: id, protocol, connected: true })));
  for (const id of ids) await backlog(id, 1);
  await db.update(unitCommand).set({ createdAt: new Date(0) });
  return ids;
}
const notConnected = () => json({ error: 'not connected', code: 'not_connected' }, 409);

it('fails what the protocol of a connected unit never takes, so the others get their turn', async () => {
  const ids = await crowd('recorder', 'n9m');
  await backlog('veh1', 1);
  gateway = (url) => (url.includes('recorder') ? notConnected() : json({ text: 'ok' }));
  await dispatchCommands();
  await dispatchCommands();
  expect((await listCommands('veh1', all)).commands[0]?.state).toBe('answered');
  expect(asked).toHaveLength(1);
  for (const id of ids)
    expect((await listCommands(id, all)).commands[0]).toMatchObject({
      state: 'failed',
      attempts: 0,
      error: 'the unit speaks n9m, which does not take reboot',
    });
  expect((await enqueueCommand(ids[0]!, { name: 'reboot' }, ADA))?.state).toBe('failed');
  await db.delete(vehicle).where(inArray(vehicle.id, ids));
});

it('gives every unit its turn although a sweep full of others stays out of reach', async () => {
  const ids = await crowd('elsewhere', null);
  await backlog('veh1', 1);
  gateway = (url) => (url.includes('elsewhere') ? notConnected() : json({ text: 'ok' }));
  const reached = async () => (await listCommands('veh1', all)).commands[0]?.state === 'answered';
  // One sweep misses it one time in 21, so twenty misses in a row mean it never gets a turn.
  for (let sweep = 0; sweep < 20 && !(await reached()); sweep += 1) await dispatchCommands();
  expect(await reached()).toBe(true);
  expect((await listCommands(ids[0]!, all)).commands[0]).toMatchObject({
    state: 'queued',
    attempts: 0,
  });
  await db.delete(vehicle).where(inArray(vehicle.id, ids));
});
