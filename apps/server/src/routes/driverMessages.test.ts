// Driver display text through buildApp: contract drift, RBAC, live assignment, independent fanout,
// a real HTTP stand-in for the gateway, and an audit record without personal text or profile data.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ACTIONS, KEY_ACTIONS, MCP_TOOLS } from '@routly/contract';
import { afterAll, expect, it } from 'vitest';
import type { User } from '../db/schema.js';

type Call = { url: string; token: string; body: Record<string, unknown> };
const calls: Call[] = [];
const gateway = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
  calls.push({
    url: req.url ?? '',
    token: req.headers.authorization ?? '',
    body,
  });
  const ident = decodeURIComponent(req.url?.split('/')[3] ?? '');
  const failed = ident.includes('failure');
  res.writeHead(failed ? 409 : 200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify(
      failed
        ? { error: 'device: terminal refused verbatim', code: 'refused' }
        : {
            rttMs: 8,
            terminalResponse: 'answered',
            driverAction: 'not_reported',
          },
    ),
  );
});
await new Promise<void>((ready) => gateway.listen(0, '127.0.0.1', ready));
const port = (gateway.address() as AddressInfo).port;
process.env.FS_GATEWAY_URL = `http://127.0.0.1:${port}`;
process.env.FS_GATEWAY_TOKEN = 'gateway-test-token';
afterAll(() => {
  gateway.closeAllConnections();
  gateway.close();
});

const { db } = await import('../db/client.js');
const {
  audit,
  driver,
  driverAssignment,
  driverGroup,
  driverGroupMember,
  organization,
  user,
  unitCommand,
  vehicle,
} = await import('../db/schema.js');
const { withOrg, acrossOrgs } = await import('../db/org.js');
const { eq } = await import('drizzle-orm');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { createApiKey } = await import('../access/apikey.js');
const { messageDrivers } = await import('../domain/drivers/index.js');
const { dispatchCommands } = await import('../domain/commands/index.js');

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
  .values([
    person('message-owner', 'owner'),
    person('message-operator', 'operator'),
    person('message-viewer', 'viewer'),
  ]);
const app = buildApp(deps());
async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const asOwner = await signIn('message-owner');
const asOperator = await signIn('message-operator');
const asViewer = await signIn('message-viewer');

await db.insert(driver).values([
  { id: 'driver-ok', name: 'Accepted Driver', employeeNumber: 'EMP-SECRET' },
  { id: 'driver-failed', name: 'Failed Driver' },
  { id: 'driver-none', name: 'No Assignment' },
  { id: 'driver-unsupported', name: 'Unsupported Driver' },
  { id: 'driver-left', name: 'Left Driver', status: 'left' },
  { id: 'driver-erased', name: '', status: 'left', erasedAt: new Date() },
]);
await db.insert(vehicle).values([
  {
    id: 'vehicle-ok',
    ident: 'message-terminal-ok',
    name: 'Accepted Van',
    plate: 'PLATE-SECRET',
    protocol: 'jt808',
    connected: true,
  },
  {
    id: 'vehicle-failed',
    ident: 'message-terminal-failure',
    name: 'Failed Van',
    protocol: 'jt808',
    connected: true,
  },
  {
    id: 'vehicle-unsupported',
    ident: 'message-terminal-teltonika',
    name: 'Teltonika Van',
    protocol: 'teltonika',
  },
]);
await db.insert(driverAssignment).values([
  {
    id: 'assignment-ok',
    driverId: 'driver-ok',
    vehicleId: 'vehicle-ok',
    beganAt: new Date(Date.now() - 60_000),
    source: 'manual',
  },
  {
    id: 'assignment-failed',
    driverId: 'driver-failed',
    vehicleId: 'vehicle-failed',
    beganAt: new Date(Date.now() - 60_000),
    source: 'manual',
  },
  {
    id: 'assignment-unsupported',
    driverId: 'driver-unsupported',
    vehicleId: 'vehicle-unsupported',
    beganAt: new Date(Date.now() - 60_000),
    source: 'manual',
  },
]);
await db.insert(driverGroup).values({ id: 'message-group', name: 'Dispatch', revision: 1 });
await db.insert(driverGroupMember).values([
  { groupId: 'message-group', driverId: 'driver-ok' },
  { groupId: 'message-group', driverId: 'driver-failed' },
  { groupId: 'message-group', driverId: 'driver-none' },
  { groupId: 'message-group', driverId: 'driver-unsupported' },
  { groupId: 'message-group', driverId: 'driver-left' },
]);

async function send(path: string, text = 'Stop at the next depot', cookie = asOperator) {
  const response = await app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ text }),
  });
  return {
    status: response.status,
    body: (await response.json()) as
      | import('@routly/contract').DriverMessageResponse
      | { error: string },
  };
}

it('resolves every direct outcome independently and audits no personal data or text', async () => {
  const text = 'PRIVATE MESSAGE TEXT';
  const accepted = await send('/v1/drivers/driver-ok/message', text);
  expect(accepted).toMatchObject({
    status: 200,
    body: {
      payloadBytes: Buffer.byteLength(text),
      results: [
        {
          driverId: 'driver-ok',
          driver: { name: 'Accepted Driver', employeeNumber: 'EMP-SECRET' },
          current: { vehicleId: 'vehicle-ok', plate: 'PLATE-SECRET', ident: 'message-terminal-ok' },
          outcome: 'accepted',
          delivery: {
            state: 'answered',
            evidence: 'terminal_response',
            driverAction: 'not_reported',
          },
        },
      ],
    },
  });
  for (const [id, outcome] of [
    ['missing', 'unknown'],
    ['driver-left', 'left'],
    ['driver-erased', 'erased'],
    ['driver-none', 'no_assignment'],
    ['driver-unsupported', 'unsupported'],
    ['driver-failed', 'send_failed'],
  ] as const) {
    const response = await send(`/v1/drivers/${id}/message`);
    expect(response.status, id).toBe(200);
    expect('results' in response.body && response.body.results[0]?.outcome).toBe(outcome);
    if (id === 'driver-failed')
      expect('results' in response.body && response.body.results[0]?.error).toBe(
        'device: terminal refused verbatim',
      );
  }
  expect(calls.at(-1)).toMatchObject({
    url: '/v1/devices/message-terminal-failure/command',
    token: 'Bearer gateway-test-token',
    body: { name: 'device.message', properties: { text: 'Stop at the next depot' } },
  });
  const rows = await db.select().from(audit);
  const logged = rows.findLast(
    (row) => row.target === 'driver-ok' && row.action === 'drivers.message',
  );
  expect(logged).toBeDefined();
  const detail = JSON.stringify(logged?.detail);
  for (const forbidden of [
    text,
    'Accepted Driver',
    'EMP-SECRET',
    'PLATE-SECRET',
    'message-terminal-ok',
  ])
    expect(detail).not.toContain(forbidden);
  expect(logged?.detail).toMatchObject({ payloadBytes: Buffer.byteLength(text) });
});

it('expands current groups, skips dormant people and deduplicates a direct union', async () => {
  const response = await send('/v1/driver-groups/message-group/message', 'Group text');
  expect(response.status).toBe(200);
  const results = 'results' in response.body ? response.body.results : [];
  expect(results.map((one) => [one.driverId, one.outcome])).toEqual([
    ['driver-failed', 'send_failed'],
    ['driver-none', 'no_assignment'],
    ['driver-ok', 'accepted'],
    ['driver-unsupported', 'unsupported'],
  ]);
  expect(results.some((one) => one.driverId === 'driver-left')).toBe(false);
  const before = calls.length;
  const union = await messageDrivers(
    { driverIds: ['driver-ok', 'driver-ok'], driverGroupIds: ['message-group'] },
    'Union text',
    { id: 'message-owner', name: 'message-owner' },
  );
  expect(
    'results' in union && union.results.filter((one) => one.driverId === 'driver-ok'),
  ).toHaveLength(1);
  expect(calls.length - before).toBe(2);
  const logged = (await db.select().from(audit)).findLast((row) => row.target === 'message-group');
  expect(logged?.action).toBe('driver-groups.message');
  expect(logged?.detail).toMatchObject({ payloadBytes: Buffer.byteLength('Group text') });
  expect((await send('/v1/driver-groups/missing/message', 'Missing group', asOwner)).status).toBe(
    404,
  );
});

it('uses one global current assignment across vehicles and sources', async () => {
  await db.insert(driver).values({ id: 'driver-precedence', name: 'Precedence Driver' });
  await db.insert(vehicle).values([
    {
      id: 'vehicle-tacho-unsupported',
      ident: 'message-terminal-tacho-unsupported',
      name: 'Tacho Unsupported',
      protocol: 'teltonika',
    },
    {
      id: 'vehicle-manual-current',
      ident: 'message-terminal-manual-current',
      name: 'Current Manual',
      protocol: 'jt808',
      connected: true,
    },
    {
      id: 'vehicle-manual-older',
      ident: 'message-terminal-manual-older',
      name: 'Older Manual',
      protocol: 'jt808',
      connected: true,
    },
    {
      id: 'vehicle-manual-ended',
      ident: 'message-terminal-manual-ended',
      name: 'Ended Manual',
      protocol: 'jt808',
      connected: true,
    },
  ]);
  const now = Date.now();
  await db.insert(driverAssignment).values([
    {
      id: 'precedence-tacho',
      driverId: 'driver-precedence',
      vehicleId: 'vehicle-tacho-unsupported',
      beganAt: new Date(now - 10_000),
      source: 'tacho',
    },
    {
      id: 'precedence-current',
      driverId: 'driver-precedence',
      vehicleId: 'vehicle-manual-current',
      beganAt: new Date(now - 20_000),
      source: 'manual',
    },
    {
      id: 'precedence-older',
      driverId: 'driver-precedence',
      vehicleId: 'vehicle-manual-older',
      beganAt: new Date(now - 30_000),
      source: 'manual',
    },
    {
      id: 'precedence-ended',
      driverId: 'driver-precedence',
      vehicleId: 'vehicle-manual-ended',
      beganAt: new Date(now - 5_000),
      endedAt: new Date(now - 1_000),
      source: 'manual',
    },
  ]);
  const before = calls.length;
  const response = await send('/v1/drivers/driver-precedence/message', 'Precedence');
  expect(response.status).toBe(200);
  expect('results' in response.body && response.body.results[0]).toMatchObject({
    outcome: 'accepted',
    current: { vehicleId: 'vehicle-manual-current', ident: 'message-terminal-manual-current' },
  });
  expect(calls.slice(before).map((one) => one.url)).toEqual([
    '/v1/devices/message-terminal-manual-current/command',
  ]);
});

it('refuses viewer and keys and never resolves another organisation into a target', async () => {
  expect((await send('/v1/drivers/driver-ok/message', 'Viewer', asViewer)).status).toBe(403);
  expect((await send('/v1/driver-groups/message-group/message', 'Viewer', asViewer)).status).toBe(
    403,
  );
  const key = await createApiKey({
    name: 'Driver text',
    owner: { id: 'message-owner', name: 'Owner', role: 'owner' },
  });
  const keyed = await app.request('/v1/drivers/driver-ok/message', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key.token}` },
    body: JSON.stringify({ text: 'Key text' }),
  });
  expect(keyed.status).toBe(401);
  expect(ACTIONS).toContain('drivers.message');
  expect(KEY_ACTIONS).not.toContain('drivers.message');
  expect(MCP_TOOLS.some((tool) => tool.action === 'drivers.message')).toBe(false);
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'other', name: 'Other organisation' }),
  );
  await withOrg('other', async () => {
    await db.insert(driver).values({ id: 'foreign-driver', name: 'Foreign Driver' });
  });
  const foreign = await send('/v1/drivers/foreign-driver/message', 'Foreign text', asOwner);
  expect('results' in foreign.body && foreign.body.results[0]?.outcome).toBe('unknown');
});

it('replays a queued message and resolves its old audit from durable command evidence', async () => {
  await db.update(vehicle).set({ connected: false }).where(eq(vehicle.id, 'vehicle-ok'));
  const queued = await send('/v1/drivers/driver-ok/message', 'Replay evidence');
  const delivery = 'results' in queued.body ? queued.body.results[0]?.delivery : null;
  expect(delivery).toMatchObject({
    state: 'queued',
    evidence: 'command_registry',
    driverAction: 'not_reported',
  });
  expect(queued.status).toBe(200);
  const before = calls.length;
  await dispatchCommands();
  expect(calls.length).toBe(before);

  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'vehicle-ok'));
  await dispatchCommands();
  const [command] = await db
    .select()
    .from(unitCommand)
    .where(eq(unitCommand.id, delivery?.commandId ?? ''));
  expect(command).toMatchObject({ name: 'device.message', state: 'answered', error: null });
  expect(calls.at(-1)?.url).toBe('/v1/devices/message-terminal-ok/command');

  const read = () =>
    app.request('/v1/audit?action=drivers.message&target=driver-ok', {
      headers: { cookie: asOwner },
    });
  const history = await read();
  expect(history.status).toBe(200);
  const body = (await history.json()) as {
    entries: Array<{ action: string; detail: string | null }>;
  };
  const row = body.entries.find((entry) => entry.action === 'drivers.message');
  expect(JSON.parse(row?.detail ?? '{}')).toMatchObject({
    results: [
      {
        driverId: 'driver-ok',
        error: null,
        delivery: {
          commandId: delivery?.commandId,
          state: 'answered',
          evidence: 'terminal_response',
          driverAction: 'not_reported',
        },
      },
    ],
  });

  await db
    .update(unitCommand)
    .set({ state: 'failed', error: 'device: exact replay error' })
    .where(eq(unitCommand.id, delivery?.commandId ?? ''));
  const reconciled = await read();
  const failed = (await reconciled.json()) as typeof body;
  expect(JSON.parse(failed.entries[0]?.detail ?? '{}')).toMatchObject({
    results: [{ error: 'device: exact replay error', delivery: { state: 'failed' } }],
  });
  expect(
    await app.request('/v1/audit?target=driver-ok', { headers: { cookie: asViewer } }),
  ).toMatchObject({ status: 403 });
});

it('presents driver-message notes only to roles holding drivers.read', async () => {
  await db.insert(driver).values({ id: 'boundary-driver', name: 'Boundary Driver' });
  await db.insert(vehicle).values({
    id: 'vehicle-boundary',
    ident: 'message-terminal-boundary',
    name: 'Boundary Van',
    protocol: 'jt808',
    connected: false,
  });
  await db.insert(driverAssignment).values({
    id: 'assignment-boundary',
    driverId: 'boundary-driver',
    vehicleId: 'vehicle-boundary',
    beganAt: new Date(Date.now() - 60_000),
    source: 'manual',
  });
  const sent = await send('/v1/drivers/boundary-driver/message', 'Boundary dispatch text');
  const delivery = 'results' in sent.body ? sent.body.results[0]?.delivery : null;
  expect(delivery).toMatchObject({ state: 'queued', evidence: 'command_registry' });
  const [stored] = await db
    .select()
    .from(unitCommand)
    .where(eq(unitCommand.id, delivery?.commandId ?? ''));
  expect(stored).toMatchObject({
    properties: { text: 'Boundary dispatch text', driverId: 'boundary-driver' },
  });
  const direct = await app.request('/v1/vehicles/vehicle-boundary/commands', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: asOperator },
    body: JSON.stringify({
      name: 'device.message',
      properties: { text: 'Direct dispatch text', driverId: 'boundary-driver' },
    }),
  });
  expect(direct.status).toBe(201);
  const directMade = (await direct.json()) as { id: string; properties: Record<string, unknown> };
  expect(directMade.properties).toEqual({ text: 'Direct dispatch text' });
  const unrelated = await app.request('/v1/vehicles/vehicle-boundary/commands', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: asOperator },
    body: JSON.stringify({ name: 'config.get', properties: { keys: ['apn'] } }),
  });
  expect(unrelated.status).toBe(201);
  const unrelatedMade = (await unrelated.json()) as { id: string };

  const readHistory = (cookie: string) =>
    app.request('/v1/vehicles/vehicle-boundary/commands', { headers: { cookie } });
  const history = await readHistory(asViewer);
  expect(history.status).toBe(200);
  const body = (await history.json()) as {
    commands: Array<{ id: string; name: string; properties: Record<string, unknown> }>;
  };
  const visible = body.commands.find((one) => one.id === delivery?.commandId);
  expect(visible).toMatchObject({ name: 'device.message', properties: {} });
  expect(body.commands.find((one) => one.id === directMade.id)?.properties).toEqual({});
  expect(body.commands.find((one) => one.id === unrelatedMade.id)?.properties).toEqual({
    keys: ['apn'],
  });

  const reporting = await readHistory(asOperator);
  expect(reporting.status).toBe(200);
  const reporterBody = (await reporting.json()) as typeof body;
  expect(reporterBody.commands.find((one) => one.id === delivery?.commandId)?.properties).toEqual({
    text: 'Boundary dispatch text',
  });
  expect(reporterBody.commands.find((one) => one.id === directMade.id)?.properties).toEqual({
    text: 'Direct dispatch text',
  });

  const auditPage = await app.request('/v1/audit?action=unit.command&target=vehicle-boundary', {
    headers: { cookie: asOwner },
  });
  expect(auditPage.status).toBe(200);
  const entries = (await auditPage.json()) as {
    entries: Array<{ detail: string | null }>;
  };
  expect(JSON.stringify(entries.entries)).not.toContain('boundary-driver');
  expect(entries.entries.some((entry) => entry.detail?.includes('Direct dispatch text'))).toBe(
    true,
  );
});

it('audits the text a driver message pushes out under its sender, without the text', async () => {
  await db.insert(driver).values({ id: 'queue-driver', name: 'Queue Driver' });
  await db.insert(vehicle).values({
    id: 'vehicle-queue',
    ident: 'message-terminal-queue',
    name: 'Queue Van',
    protocol: 'jt808',
    connected: false,
  });
  await db.insert(driverAssignment).values({
    id: 'assignment-queue',
    driverId: 'queue-driver',
    vehicleId: 'vehicle-queue',
    beganAt: new Date(Date.now() - 60_000),
    source: 'manual',
  });
  await send('/v1/drivers/queue-driver/message', 'Oldest private text', asOwner);
  for (let index = 0; index < 10; index += 1)
    await send('/v1/drivers/queue-driver/message', `Text ${index}`, asOperator);
  const rows = await db
    .select()
    .from(unitCommand)
    .where(eq(unitCommand.vehicleId, 'vehicle-queue'));
  const oldest = rows.find((row) => row.properties.text === 'Oldest private text');
  expect(oldest).toMatchObject({
    state: 'cancelled',
    error: 'queue full',
    askedBy: 'message-owner',
  });
  expect(rows.filter((row) => row.state === 'queued')).toHaveLength(10);
  const dropped = await db.select().from(audit).where(eq(audit.action, 'unit.command.dropped'));
  expect(dropped).toHaveLength(1);
  expect(dropped[0]).toMatchObject({
    actorId: 'message-operator',
    target: 'vehicle-queue',
    detail: { commandId: oldest?.id, name: 'device.message', askedBy: 'message-owner' },
  });
  expect(JSON.stringify(dropped)).not.toMatch(/private text|queue-driver/);
});

it('cancels a queued message after handover without touching other queued work', async () => {
  await db.insert(driver).values([
    { id: 'handover-a', name: 'Driver A' },
    { id: 'handover-b', name: 'Driver B' },
  ]);
  await db.insert(vehicle).values({
    id: 'vehicle-handover',
    ident: 'message-terminal-handover',
    name: 'Handover Van',
    protocol: 'jt808',
    connected: false,
  });
  const assignment = await app.request('/v1/drivers/handover-a/assignments', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: asOperator },
    body: JSON.stringify({
      vehicleId: 'vehicle-handover',
      beganAt: new Date(Date.now() - 60_000).toISOString(),
    }),
  });
  expect(assignment.status).toBe(201);
  const assignmentA = (await assignment.json()) as { id: string };

  const queuedA = await send('/v1/drivers/handover-a/message', 'Private text for A');
  const deliveryA = 'results' in queuedA.body ? queuedA.body.results[0]?.delivery : null;
  expect(deliveryA).toMatchObject({ state: 'queued', evidence: 'command_registry' });

  const unrelatedResponse = await app.request('/v1/vehicles/vehicle-handover/commands', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: asOperator },
    body: JSON.stringify({ name: 'config.get', properties: { keys: ['apn'] } }),
  });
  expect(unrelatedResponse.status).toBe(201);
  const unrelated = (await unrelatedResponse.json()) as { id: string };

  const switchedAt = new Date().toISOString();
  const ended = await app.request(`/v1/drivers/handover-a/assignments/${assignmentA.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: asOperator },
    body: JSON.stringify({ endedAt: switchedAt }),
  });
  expect(ended.status).toBe(200);
  const assignedB = await app.request('/v1/drivers/handover-b/assignments', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: asOperator },
    body: JSON.stringify({ vehicleId: 'vehicle-handover', beganAt: switchedAt }),
  });
  expect(assignedB.status).toBe(201);

  const queuedB = await send('/v1/drivers/handover-b/message', 'Text for B');
  const deliveryB = 'results' in queuedB.body ? queuedB.body.results[0]?.delivery : null;
  expect(deliveryB).toMatchObject({ state: 'queued', evidence: 'command_registry' });

  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'vehicle-handover'));
  const before = calls.length;
  for (let sweep = 0; sweep < 3; sweep += 1) await dispatchCommands();

  const rows = await db.select().from(unitCommand);
  const stale = rows.find((row) => row.id === deliveryA?.commandId);
  expect(stale).toMatchObject({
    state: 'cancelled',
    attempts: 0,
    sentAt: null,
    error: 'the driver no longer drives this unit',
  });
  expect(rows.find((row) => row.id === unrelated.id)).toMatchObject({ state: 'answered' });
  expect(rows.find((row) => row.id === deliveryB?.commandId)).toMatchObject({ state: 'answered' });
  expect(rows.filter((row) => row.properties.text === 'Private text for A')).toHaveLength(1);

  const sent = calls.slice(before);
  expect(
    sent.some(
      (call) =>
        (call.body.properties as { text?: string } | undefined)?.text === 'Private text for A',
    ),
  ).toBe(false);
  expect(
    sent.filter(
      (call) => (call.body.properties as { text?: string } | undefined)?.text === 'Text for B',
    ),
  ).toHaveLength(1);
  expect(sent.find((call) => call.body.name === 'config.get')?.body).toEqual({
    name: 'config.get',
    properties: { keys: ['apn'] },
  });

  const history = await app.request('/v1/audit?action=drivers.message&target=handover-a', {
    headers: { cookie: asOwner },
  });
  expect(history.status).toBe(200);
  const body = (await history.json()) as {
    entries: Array<{ action: string; detail: string | null }>;
  };
  const row = body.entries.find((entry) => entry.action === 'drivers.message');
  expect(JSON.parse(row?.detail ?? '{}')).toMatchObject({
    results: [
      {
        driverId: 'handover-a',
        delivery: {
          commandId: deliveryA?.commandId,
          state: 'cancelled',
          evidence: 'command_registry',
        },
      },
    ],
  });
});

it('cancels tacho text after a manual handover and preserves current delivery', async () => {
  await db.insert(driver).values([
    { id: 'tacho-handover-a', name: 'Tacho Driver A' },
    { id: 'tacho-handover-b', name: 'Tacho Driver B' },
    { id: 'tacho-current-a', name: 'Current Tacho Driver A' },
  ]);
  await db.insert(vehicle).values([
    {
      id: 'vehicle-tacho-handover',
      ident: 'message-terminal-tacho-handover',
      name: 'Tacho Handover Van',
      protocol: 'jt808',
      connected: false,
    },
    {
      id: 'vehicle-tacho-current',
      ident: 'message-terminal-tacho-current',
      name: 'Current Tacho Van',
      protocol: 'jt808',
      connected: false,
    },
  ]);
  await db.insert(driverAssignment).values([
    {
      id: 'assignment-tacho-handover-a',
      driverId: 'tacho-handover-a',
      vehicleId: 'vehicle-tacho-handover',
      beganAt: new Date(Date.now() - 60_000),
      source: 'tacho',
    },
    {
      id: 'assignment-tacho-current-a',
      driverId: 'tacho-current-a',
      vehicleId: 'vehicle-tacho-current',
      beganAt: new Date(Date.now() - 60_000),
      source: 'tacho',
    },
  ]);

  const stale = await send('/v1/drivers/tacho-handover-a/message', 'Tacho text for old A');
  const staleDelivery = 'results' in stale.body ? stale.body.results[0]?.delivery : null;
  expect(staleDelivery).toMatchObject({ state: 'queued', evidence: 'command_registry' });
  const current = await send('/v1/drivers/tacho-current-a/message', 'Tacho text for current A');
  const currentDelivery = 'results' in current.body ? current.body.results[0]?.delivery : null;
  expect(currentDelivery).toMatchObject({ state: 'queued', evidence: 'command_registry' });

  const assignedB = await app.request('/v1/drivers/tacho-handover-b/assignments', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: asOperator },
    body: JSON.stringify({
      vehicleId: 'vehicle-tacho-handover',
      beganAt: new Date().toISOString(),
    }),
  });
  expect(assignedB.status).toBe(201);
  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'vehicle-tacho-handover'));
  await db.update(vehicle).set({ connected: true }).where(eq(vehicle.id, 'vehicle-tacho-current'));
  const before = calls.length;
  for (let sweep = 0; sweep < 2; sweep += 1) await dispatchCommands();

  const rows = await db.select().from(unitCommand);
  expect(rows.find((row) => row.id === staleDelivery?.commandId)).toMatchObject({
    state: 'cancelled',
    attempts: 0,
    sentAt: null,
    properties: { text: 'Tacho text for old A', driverId: 'tacho-handover-a' },
  });
  expect(rows.find((row) => row.id === currentDelivery?.commandId)).toMatchObject({
    state: 'answered',
    properties: { text: 'Tacho text for current A', driverId: 'tacho-current-a' },
  });
  const sent = calls.slice(before);
  expect(
    sent.some(
      (call) =>
        (call.body.properties as { text?: string } | undefined)?.text === 'Tacho text for old A',
    ),
  ).toBe(false);
  expect(
    sent.filter(
      (call) =>
        (call.body.properties as { text?: string } | undefined)?.text ===
        'Tacho text for current A',
    ),
  ).toHaveLength(1);
});

it('keeps the full non-ASCII exact JT body and refuses one byte more before dispatch', async () => {
  const exact = `${'é'.repeat(510)}a`;
  expect(Buffer.byteLength(exact)).toBe(1021);
  expect((await send('/v1/drivers/driver-ok/message', exact)).status).toBe(200);
  expect((calls.at(-1)!.body.properties as Record<string, unknown>).text).toBe(exact);
  const before = calls.length;
  const oversized = await send('/v1/drivers/driver-ok/message', 'é'.repeat(511));
  expect(oversized.status).toBe(400);
  expect(oversized.body).toEqual({ error: 'text is at most 1021 UTF-8 bytes' });
  expect(calls.length).toBe(before);
});
