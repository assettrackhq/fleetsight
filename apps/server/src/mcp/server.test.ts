import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, vi } from 'vitest';
import type { Role } from '../access/rbac.js';
import type { ApiKey } from '../db/schema.js';

const broken = vi.hoisted(() => ({ audit: false, units: false }));
vi.mock('../infra/audit.js', async (original) => {
  const real = await original<typeof import('../infra/audit.js')>();
  return {
    ...real,
    writeAudit: (deed: Parameters<typeof real.writeAudit>[0]) => {
      if (broken.audit) throw new Error('audit table on 10.0.0.5 is gone');
      return real.writeAudit(deed);
    },
  };
});

vi.mock('../domain/fleet/index.js', async (original) => {
  const real = await original<typeof import('../domain/fleet/index.js')>();
  return {
    ...real,
    listUnits: (...args: Parameters<typeof real.listUnits>) => {
      if (broken.units) throw new Error('connection to 10.0.0.5:5432 refused');
      return real.listUnits(...args);
    },
  };
});

const { db } = await import('../db/client.js');
const { event, unitCommand, vehicle } = await import('../db/schema.js');
const { createFleetMcpServer } = await import('./server.js');
const { guard } = await import('./caller.js');
const { HANDLERS, SERVED } = await import('./handlers.js');
const { WRITES } = await import('./writes/index.js');
const { limits } = await import('../config/limits.js');
const { keyCeiling } = await import('../access/apikey.js');

const keyFor = (role: Role, patch: Partial<ApiKey> = {}): ApiKey => ({
  id: `k-${role}`,
  name: `${role} key`,
  role,
  prefix: 'fsk_abcdefgh',
  hash: `hash-${role}`,
  ownerUserId: null,
  createdBy: 'Owner',
  createdAt: new Date(0),
  lastUsedAt: null,
  revokedAt: null,
  ranges: [],
  countries: [],
  countriesSeen: [],
  noticesDue: [],
  /// Everything the role allows: the widest a key of that role can be, and so the right default
  /// for a test about everything else.
  actions: keyCeiling(role),
  expiresAt: null,
  ...patch,
});

/// One client talking to one server over the pair the SDK hands out: the same handshake and the same
/// framing a real client gets, with no HTTP in the way.
async function connect(key: ApiKey | null): Promise<Client> {
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientSide),
    createFleetMcpServer({ key }).connect(serverSide),
  ]);
  return client;
}

type Called = {
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const call = (client: Client, name: string, args: Record<string, unknown> = {}) =>
  client.callTool({ name, arguments: args }) as Promise<Called>;

const data = (answer: Called) => answer.structuredContent ?? {};
const rowsOf = (answer: Called) => (data(answer).rows ?? []) as Record<string, unknown>[];
const err = (answer: Called) => data(answer) as { error?: string; code?: string; hint?: string };

/// A resource answers JSON in its one text block; a blob would be a bug in the server, not a shape
/// the test has to carry.
function read(answer: { contents: unknown[] }): Record<string, unknown> {
  const first = answer.contents[0] as { text?: string };
  if (typeof first?.text !== 'string') throw new Error('a resource answered no text');
  return JSON.parse(first.text) as Record<string, unknown>;
}

async function addVehicle(id: string, patch: Partial<typeof vehicle.$inferInsert> = {}) {
  await db.insert(vehicle).values({ id, ident: `${id}-ident`, name: id, ...patch });
}

async function addEvent(
  id: string,
  vehicleId: string,
  patch: Partial<typeof event.$inferInsert> = {},
) {
  await db.insert(event).values({
    id,
    key: `key-${id}`,
    ident: `${vehicleId}-ident`,
    vehicleId,
    type: 'harsh_brake',
    severity: 2,
    occurredAt: new Date(),
    receivedAt: new Date(),
    ...patch,
  });
}

/**
 * One fleet for the whole file, because one database serves the whole file: a test that added its
 * own units would change what `list_units` counts for every other test. Each test that needs cards
 * puts them on a unit of its own instead, and filters by it.
 */
const NOW = Date.now();
await addVehicle('veh-1', { name: 'Van', acc: true, speedKmh: 40, lastSeenAt: new Date(NOW) });
await addVehicle('veh-2', { name: 'Truck', acc: false, speedKmh: 0, lastSeenAt: new Date(NOW) });
await addVehicle('veh-3', { name: 'Trailer', lastSeenAt: new Date(NOW - 60 * 60 * 1000) });

/// The ones that write. Named here rather than read off the handlers, so a read that quietly starts
/// writing fails this test instead of passing it.
const WRITING = new Set([
  'run_report',
  'save_report',
  'review_event',
  'request_footage',
  'share_clip',
  'save_dashboard',
  'comment_on_event',
  'comment_on_trip',
  'delete_saved_report',
  'update_saved_report',
  'update_dashboard',
  'delete_dashboard',
  'add_unit',
  'import_units',
  'update_unit',
  'remove_unit',
  'save_unit_group',
  'delete_unit_group',
  'save_zone',
  'delete_zone',
  'save_zone_group',
  'delete_zone_group',
  'save_alert',
  'delete_alert',
  'update_settings',
]);

/// The writes that take something away. A client that asks a person before a destructive call reads
/// this annotation, so the ones that delete have to carry it and nothing else may.
const DESTROYING = new Set([
  'delete_saved_report',
  'delete_dashboard',
  'remove_unit',
  'delete_unit_group',
  'delete_zone',
  'delete_zone_group',
  'delete_alert',
]);

it('answers the tool list and the skill without a key', async () => {
  const client = await connect(null);

  const listed = await client.listTools();
  /// The card in Settings and the server have to name the same tools, or somebody pastes a key and
  /// then watches a client fail on a tool it was promised.
  expect(listed.tools.map((tool) => tool.name)).toEqual(SERVED.map((tool) => tool.name));

  for (const tool of listed.tools) {
    /// A write says it is one, because a client that asks the person first has to be able to tell,
    /// and says whether it takes something away.
    expect(tool.annotations?.readOnlyHint).toBe(!WRITING.has(tool.name));
    expect(tool.annotations?.destructiveHint, tool.name).toBe(DESTROYING.has(tool.name));
    /// snake_case is the wire name; a client shows the title to a person.
    expect(tool.annotations?.title).not.toMatch(/_/);
    expect(tool.description).toBeTruthy();
  }

  const instructions = client.getInstructions() ?? '';
  expect(instructions).toContain('| What is asked | Tool |');
  for (const tool of listed.tools) expect(instructions).toContain(tool.name);
});

it('keeps driver-message notes out of MCP command history for keys of every role', async () => {
  await db.insert(unitCommand).values({
    id: 'command-note-mcp',
    vehicleId: 'veh-1',
    name: 'device.message',
    properties: { text: 'Role-checked dispatch note', driverId: 'driver-mcp' },
    expiresAt: new Date('2038-01-01T00:00:00.000Z'),
  });
  for (const role of ['owner', 'viewer'] as const) {
    const client = await connect(keyFor(role));
    const answer = await call(client, 'list_commands', { vehicleId: 'veh-1' });
    const note = rowsOf(answer).find((one) => one.id === 'command-note-mcp');
    expect(note?.properties, role).toEqual({});
    await client.close();
  }
});

/// The tools whose arguments are required: a key is checked before them, but the client validates
/// the shape first, so the sweep has to send something a schema accepts.
const SAMPLE: Record<string, Record<string, unknown>> = {
  find_nearest_units: { lat: 10, lon: 20 },
  review_event: { eventId: 'evt-1' },
  request_footage: {
    vehicleId: 'veh-1',
    channels: [1],
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-01-01T00:10:00.000Z',
  },
  share_clip: { mediaId: 'med-1' },
  run_report: { reportId: 'trips', from: '2026-01-01', to: '2026-01-01' },
  save_report: { name: 'nope', spec: {} },
  update_saved_report: { reportId: 'trips' },
  run_dashboard: { dashboardId: 'dash-1' },
  save_dashboard: { name: 'nope', definition: { widgets: [] } },
  get_event: { eventId: 'evt-1' },
  get_unit: { unitId: 'veh-1' },
  list_trips: { unitId: 'veh-1' },
  get_trip_thread: { unitId: 'veh-1', begin: '2026-01-01T00:00:00.000Z' },
  read_sensors: { unitId: 'veh-1' },
  list_sensor_config: { unitId: 'veh-1' },
  read_device_log: { unitId: 'veh-1' },
  comment_on_event: { eventId: 'evt-1', text: 'nope' },
  comment_on_trip: { unitId: 'veh-1', begin: '2026-01-01T00:00:00.000Z', text: 'nope' },
  delete_saved_report: { reportId: 'rep-1' },
  update_dashboard: { dashboardId: 'dash-1', version: 1, name: 'nope' },
  delete_dashboard: { dashboardId: 'dash-1' },
  add_unit: { name: 'nope', ident: 'nope' },
  import_units: { rows: [{ ident: 'nope' }] },
  update_unit: { unitId: 'veh-1', name: 'nope' },
  remove_unit: { unitId: 'veh-1' },
  delete_unit_group: { groupId: 'grp-1' },
  list_commands: { vehicleId: 'veh-1' },
  zone_visits: { zoneId: 'zone-1' },
  save_zone: {
    name: 'nope',
    colour: '#336699',
    shape: { kind: 'circle', lat: 10, lon: 20, radiusM: 100 },
  },
  delete_zone: { zoneId: 'zone-1' },
  delete_zone_group: { groupId: 'zgr-1' },
  save_alert: {
    name: 'nope',
    level: 'low',
    trigger: { kind: 'trip' },
    actions: [{ kind: 'task', assignee: null, note: '' }],
  },
  test_alert: { alertId: 'alert-1', unitId: 'veh-1', days: 1 },
  delete_alert: { alertId: 'alert-1' },
  update_settings: { fleetName: 'nope' },
};

it('refuses every tool without a key, and says where to get one', async () => {
  const client = await connect(null);

  for (const tool of SERVED) {
    const answer = await call(client, tool.name, SAMPLE[tool.name] ?? {});
    expect(answer.isError, `${tool.name} answered without a key`).toBe(true);
    expect(err(answer).code).toBe('no_key');
    expect(err(answer).hint).toContain('Bearer fsk_');
    expect(err(answer).hint).toContain('Account → API keys');
  }
});

it('holds a tool to what the key may do, not to what the role may do', () => {
  const viewer = keyFor('viewer');
  const owner = keyFor('owner');

  /// A token that was sent and named no live key is told which, not that nothing arrived.
  expect(guard(null, { key: null, unresolved: 'revoked' })?.structuredContent).toMatchObject({
    code: 'not_allowed',
    error: 'this key is revoked',
  });
  expect(guard(null, { key: null, unresolved: 'unknown' })?.structuredContent).toMatchObject({
    code: 'unknown_key',
    hint: expect.stringContaining('Account → API keys'),
  });
  expect(guard(null, { key: null, unresolved: 'revoked' })?.structuredContent?.hint).toContain(
    'Account → API keys',
  );
  expect(guard(null, { key: viewer })).toBe(null);

  /// Running a report is open to every role, so a viewer's key runs one. Saving it is not, and
  /// that is the line the guard has to hold: the key's own role, not the tool's reputation.
  expect(guard('report.run', { key: viewer })).toBe(null);
  const low = guard('report.save', { key: viewer });
  expect(low?.structuredContent?.code).toBe('not_allowed');
  expect(low?.structuredContent?.hint).toContain('operator');
  expect(guard('report.save', { key: owner })).toBe(null);

  /// On no key's list, whatever the role: a leaked key must not mint itself a wider one, lock its
  /// owner out of the console, or destroy the footage the product exists to keep.
  for (const action of ['users.write', 'keys.write', 'media.delete', 'unit.control'] as const) {
    const refused = guard(action, { key: owner });
    expect(refused?.structuredContent?.code).toBe('not_allowed');
    expect(refused?.structuredContent?.hint).toContain('whatever its role');
  }

  /// A revoked key is already gone by the time a request resolves it, but the check does not lean
  /// on that: revoked is refused here too.
  const revoked = guard('report.run', { key: keyFor('owner', { revokedAt: new Date() }) });
  expect(revoked?.structuredContent?.code).toBe('not_allowed');
});

it('refuses a key narrower than its role, and says it was not given the action', () => {
  /// What the screen mints by default is the whole ceiling; this is the key somebody unticked.
  const narrow = keyFor('owner', { actions: ['report.run'] });

  expect(guard('report.run', { key: narrow })).toBe(null);
  const refused = guard('settings.write', { key: narrow });
  expect(refused?.structuredContent?.code).toBe('not_allowed');
  /// Three refusals wear the same code, so the hint has to say which question said no: an agent
  /// told only "not allowed" retries, and a wider role would not help here.
  expect(refused?.structuredContent?.hint).toContain('was not given it');
  expect(refused?.structuredContent?.hint).toContain('report.run');
});

it('refuses an expired key by name rather than as a missing one', () => {
  const stale = keyFor('owner', { expiresAt: new Date(Date.now() - 1000) });

  /// Even the read every role may do: the key itself stopped working, before any question about
  /// what it may reach.
  const refused = guard(null, { key: stale });
  expect(refused?.structuredContent?.code).toBe('expired');
  expect(refused?.structuredContent?.hint).toContain('will not work');

  expect(
    guard('report.run', { key: keyFor('owner', { expiresAt: new Date(Date.now() + 1000) }) }),
  ).toBe(null);
});

it('reads the key again on every call when handed a function, so a revocation lands mid-session', async () => {
  let key: ApiKey | null = keyFor('viewer');
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientSide),
    createFleetMcpServer(async () => ({ key })).connect(serverSide),
  ]);

  expect((await call(client, 'list_units')).isError).toBeFalsy();
  key = null;
  expect((await call(client, 'list_units')).isError).toBe(true);
});

it('lists units with the board figures, a page at a time', async () => {
  const client = await connect(keyFor('viewer'));

  const all = await call(client, 'list_units');
  expect(all.isError).toBeUndefined();
  expect(data(all).total).toBe(3);
  expect(all.content[0]?.text).toContain('3 units');
  expect(all.content[0]?.text).toContain('1 moving');
  expect(all.content[0]?.text).toContain('1 off the air');

  const moving = await call(client, 'list_units', { status: 'moving' });
  expect(rowsOf(moving).map((row) => row.id)).toEqual(['veh-1']);

  const first = await call(client, 'list_units', { limit: 2 });
  expect(rowsOf(first)).toHaveLength(2);
  expect(data(first).nextCursor).toBe('2');
  const second = await call(client, 'list_units', { limit: 2, cursor: '2' });
  expect(rowsOf(second)).toHaveLength(1);
  expect(data(second).nextCursor).toBeUndefined();

  /// `fields` is the whole reason a first unfiltered list does not eat a context window.
  const thin = await call(client, 'list_units', { fields: ['id', 'status'] });
  expect(Object.keys(rowsOf(thin)[0] ?? {})).toEqual(['id', 'status']);
  /// A `fields` naming nothing real would otherwise answer a page of empty objects, which reads as
  /// an empty fleet.
  const nonsense = await call(client, 'list_units', { fields: ['nope'] });
  expect(Object.keys(rowsOf(nonsense)[0] ?? {})).toContain('status');
});

it('lists cards the way the board filters them, and keeps a key out of the text', async () => {
  await addEvent('t-1', 'veh-2', { type: 'harsh_brake', severity: 2 });
  await addEvent('t-2', 'veh-2', { type: 'overspeed', severity: 5 });
  await addEvent('t-3', 'veh-2', { type: 'lens_blocked', severity: 1, onBoard: false });
  /// Somebody pasted a key into a review note. It comes back out through this tool, which is the
  /// one place to catch it.
  await addEvent('t-4', 'veh-2', {
    type: 'overspeed',
    severity: 4,
    outcome: 'see fsk_livekey12345678 for the pull',
  });
  const client = await connect(keyFor('viewer'));
  const mine = { unit: 'veh-2' };

  const all = await call(client, 'list_events', mine);
  /// `t-3` is an event kept as a record, not work on the board.
  expect(data(all).total).toBe(3);

  const hard = await call(client, 'list_events', { ...mine, severity: 4 });
  expect(rowsOf(hard)).toHaveLength(2);

  const speeding = await call(client, 'list_events', { ...mine, type: 'overspeed' });
  expect(rowsOf(speeding)).toHaveLength(2);

  const named = await call(client, 'list_events', { ...mine, q: 'truck' });
  expect(rowsOf(named)).toHaveLength(3);

  /// A window that ends before anything happened finds nothing, rather than ignoring the window.
  const old = await call(client, 'list_events', { ...mine, from: '2020-01-01', to: '2020-01-02' });
  expect(data(old).total).toBe(0);

  const text = JSON.stringify(all);
  expect(text).not.toContain('fsk_livekey12345678');
  expect(text).toContain('fsk_…');
});

it('walks the cards without repeating or skipping one', async () => {
  /// Minutes apart, so the walk crosses pages of cards that sort by time.
  for (let n = 0; n < 5; n++) {
    await addEvent(`w-${n}`, 'veh-3', { occurredAt: new Date(NOW - n * 60_000) });
  }
  const client = await connect(keyFor('viewer'));

  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const answer = await call(client, 'list_events', {
      unit: 'veh-3',
      limit: 2,
      ...(cursor ? { cursor } : {}),
    });
    for (const row of rowsOf(answer)) {
      seen.push((row.event as { id: string }).id);
    }
    cursor = data(answer).nextCursor as string | undefined;
  } while (cursor);

  expect(seen).toHaveLength(5);
  expect(new Set(seen).size).toBe(5);
});

it("walks past the board's own page cap when asked for a bigger page", async () => {
  /// The board answers at most `limits.pages.events.most` cards a page; a cursor built from the
  /// size the caller asked for would point back at the first page once a walk got that far.
  const most = limits.pages.events.most;
  for (let n = 0; n <= most; n++) {
    await addEvent(`cap-${n}`, 'veh-3', { occurredAt: new Date(NOW - n * 1000) });
  }
  const client = await connect(keyFor('viewer'));

  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let round = 0; round < 5; round++) {
    const answer = await call(client, 'list_events', {
      unit: 'veh-3',
      limit: 500,
      ...(cursor ? { cursor } : {}),
    });
    for (const row of rowsOf(answer)) seen.add((row.event as { id: string }).id);
    cursor = data(answer).nextCursor as string | undefined;
    if (!cursor) break;
  }

  expect(cursor).toBeUndefined();
  expect([...seen].filter((id) => id.startsWith('cap-'))).toHaveLength(most + 1);
});

it('names the fields the reports really use', async () => {
  const client = await connect(keyFor('viewer'));

  const all = await call(client, 'describe_schema');
  const shapes = data(all).shapes as Record<string, { fields: Record<string, unknown> }>;
  expect(Object.keys(shapes)).toEqual(['unit', 'event', 'report', 'dashboard']);

  /// The hole this tool closes: the trips source calls it `durationMin`, and a mock once called it
  /// something else.
  expect(JSON.stringify(shapes.report)).toContain('durationMin');
  expect(Object.keys(shapes.report?.fields ?? {})).toEqual([
    'trips',
    'events',
    'media',
    'units',
    'health',
    'zoneVisits',
    'stops',
  ]);
  expect(Object.keys(shapes.unit?.fields ?? {})).toContain('dataMonthBytes');

  const one = await call(client, 'describe_schema', { of: 'event' });
  expect(Object.keys((data(one).shapes ?? {}) as object)).toEqual(['event']);

  const screen = await call(client, 'describe_schema', { of: 'dashboard' });
  const shown = data(screen).shapes as Record<string, { fields: Record<string, unknown> }>;
  expect(Object.keys(shown)).toEqual(['dashboard']);
  expect(Object.keys(shown.dashboard?.fields ?? {})).toEqual(
    expect.arrayContaining([
      'cards',
      'cards[].w',
      'cards[].config.fields',
      'cards[].config.only',
      'cards[].config.show',
      'widgets[].layout',
      'widgets[].view.kind',
    ]),
  );
});

it('addresses one unit and one card, and refuses both without a key', async () => {
  await addEvent('r-1', 'veh-1');
  const client = await connect(keyFor('viewer'));

  const listed = await client.listResourceTemplates();
  expect(listed.resourceTemplates.map((one) => one.uriTemplate)).toEqual([
    'routly://unit/{id}',
    'routly://event/{id}',
  ]);

  expect(read(await client.readResource({ uri: 'routly://unit/veh-1' })).name).toBe('Van');
  expect(read(await client.readResource({ uri: 'routly://event/r-1' })).vehicleName).toBe('Van');
  expect(read(await client.readResource({ uri: 'routly://unit/nope' })).code).toBe('not_found');

  const stranger = await connect(null);
  const refused = await stranger.readResource({ uri: 'routly://unit/veh-1' });
  expect(read(refused).code).toBe('no_key');
});

it("leaves an audit row for an agent's read, naming the key and what it asked about", async () => {
  const { audit } = await import('../db/schema.js');
  const client = await connect(keyFor('viewer'));
  await call(client, 'list_events', { unit: 'veh-1' });

  const line = (await db.select().from(audit))
    .filter((row) => row.action === 'agent.list_events')
    .at(-1);
  expect(line).toMatchObject({ actorName: 'viewer key', actorKind: 'agent', target: 'veh-1' });
  expect(line?.detail).toMatchObject({ unit: 'veh-1', keyId: 'k-viewer' });

  await call(client, 'zone_visits', { zoneId: 'z-nowhere' });
  const zone = (await db.select().from(audit))
    .filter((row) => row.action === 'agent.zone_visits')
    .at(-1);
  expect(zone?.target).toBe('z-nowhere');
});

it('names the person a key belongs to on the audit row of its call', async () => {
  const { audit, user } = await import('../db/schema.js');
  await db
    .insert(user)
    .values({ id: 'u-keyholder', email: 'kh@example.com', role: 'owner', passwordHash: 'x' });
  const client = await connect(keyFor('owner', { id: 'k-owned', ownerUserId: 'u-keyholder' }));
  await call(client, 'update_settings', { fleetName: 'Owned', dryRun: true });

  const line = (await db.select().from(audit))
    .filter((row) => row.action === 'agent.update_settings')
    .at(-1);
  expect(line?.detail).toMatchObject({ keyId: 'k-owned', owner: 'u-keyholder' });
});

it('audits an agent running a report as a write or reading dashboards like any other read', async () => {
  const { audit } = await import('../db/schema.js');
  const client = await connect(keyFor('viewer'));
  await call(client, 'run_report', SAMPLE.run_report!);
  await call(client, 'list_dashboards', {});
  await call(client, 'run_dashboard', SAMPLE.run_dashboard!);

  const rows = await db.select().from(audit);
  const actions = new Set(rows.map((row) => row.action));
  expect(actions).toContain('report.run');
  for (const tool of ['list_dashboards', 'run_dashboard'])
    expect(actions, tool).toContain(`agent.${tool}`);
  const ran = rows.filter((row) => row.action === 'report.run').at(-1);
  expect(ran).toMatchObject({ actorName: 'viewer key', actorKind: 'agent' });
  expect(ran?.detail).toMatchObject({ keyId: 'k-viewer', rows: expect.any(Number) });
});

it("audits an agent's read of a resource, naming the key and the unit or card", async () => {
  const { audit } = await import('../db/schema.js');
  const client = await connect(keyFor('viewer'));
  await client.readResource({ uri: 'routly://unit/veh-1' });
  await client.readResource({ uri: 'routly://event/r-1' });

  const rows = await db.select().from(audit);
  const unit = rows.filter((row) => row.action === 'agent.resource.unit').at(-1);
  const card = rows.filter((row) => row.action === 'agent.resource.event').at(-1);
  expect(unit).toMatchObject({ actorName: 'viewer key', actorKind: 'agent', target: 'veh-1' });
  expect(unit?.detail).toMatchObject({ keyId: 'k-viewer' });
  expect(card).toMatchObject({ actorKind: 'agent', target: 'r-1' });
});

it('leaves no resource row for a caller with no key', async () => {
  const { audit } = await import('../db/schema.js');
  const before = (await db.select().from(audit)).length;
  await (await connect(null)).readResource({ uri: 'routly://unit/veh-1' });
  expect((await db.select().from(audit)).length).toBe(before);
});

it('turns a throw in the domain into a refusal with a hint, keeps the cause in the log and audits the call', async () => {
  const { audit } = await import('../db/schema.js');
  const { log } = await import('../infra/log.js');
  const logged = vi.spyOn(log, 'error').mockImplementation(() => undefined);
  const shape = HANDLERS.list_units!;
  const real = shape.run;
  shape.run = async () => {
    throw new Error('connection to 10.0.0.5:5432 refused');
  };
  try {
    const answer = await call(await connect(keyFor('viewer')), 'list_units', {});

    expect(answer.isError).toBe(true);
    expect(err(answer).code).toBe('internal');
    expect(err(answer).hint).toBeTruthy();
    const said = JSON.stringify(answer);
    expect(said).not.toContain('10.0.0.5');
    expect(said).not.toMatch(/\bat .*\.ts/);

    expect(logged).toHaveBeenCalledOnce();
    expect(logged.mock.calls[0]?.[0]).toMatchObject({
      tool: 'list_units',
      err: { message: expect.stringContaining('10.0.0.5') },
    });

    const line = (await db.select().from(audit))
      .filter((row) => row.action === 'agent.list_units')
      .at(-1);
    expect(line?.detail).toMatchObject({ keyId: 'k-viewer', refused: 'internal' });
  } finally {
    shape.run = real;
    logged.mockRestore();
  }
});

it('turns a throw behind a resource into the same refusal, and keeps the cause in the log', async () => {
  const { log } = await import('../infra/log.js');
  const logged = vi.spyOn(log, 'error').mockImplementation(() => undefined);
  broken.units = true;
  try {
    const answer = await (await connect(keyFor('viewer'))).readResource({
      uri: 'routly://unit/veh-1',
    });
    expect(read(answer).code).toBe('internal');
    expect(JSON.stringify(answer)).not.toContain('10.0.0.5');
    expect(logged.mock.calls[0]?.[0]).toMatchObject({ tool: 'resource.unit' });
  } finally {
    broken.units = false;
    logged.mockRestore();
  }
});

it('turns a failed audit of a read into a refusal without the cause', async () => {
  const { log } = await import('../infra/log.js');
  const logged = vi.spyOn(log, 'error').mockImplementation(() => undefined);
  broken.audit = true;
  try {
    const answer = await call(await connect(keyFor('viewer')), 'list_units', {});

    expect(answer.isError).toBe(true);
    expect(err(answer).code).toBe('internal');
    expect(JSON.stringify(answer)).not.toContain('10.0.0.5');
    expect(logged.mock.calls[0]?.[0]).toMatchObject({
      tool: 'list_units',
      err: { message: expect.stringContaining('10.0.0.5') },
    });
  } finally {
    broken.audit = false;
    logged.mockRestore();
  }
});

it('rolls a write back when its audit row cannot be written, so the refusal tells the truth', async () => {
  const { log } = await import('../infra/log.js');
  const logged = vi.spyOn(log, 'error').mockImplementation(() => undefined);
  const client = await connect(keyFor('owner'));
  const before = data(await call(client, 'get_settings', {})).fleetName;
  broken.audit = true;
  try {
    const answer = await call(client, 'update_settings', { fleetName: 'Written before the audit' });

    expect(answer.isError).toBe(true);
    expect(err(answer).code).toBe('internal');
    expect(JSON.stringify(answer)).not.toContain('10.0.0.5');
  } finally {
    broken.audit = false;
    logged.mockRestore();
  }
  expect(data(await call(client, 'get_settings', {})).fleetName).toBe(before);
});

it('rehearses a write with dryRun: the answer the call would get, nothing written, a read row left', async () => {
  const client = await connect(keyFor('owner'));
  const before = data(await call(client, 'get_settings', {})).fleetName;

  const dry = await call(client, 'update_settings', { fleetName: 'Only rehearsed', dryRun: true });
  expect(dry.isError).toBeUndefined();
  expect(data(dry)).toMatchObject({ fleetName: 'Only rehearsed', dryRun: true });
  expect(dry.content[0]?.text).toMatch(/^Dry run, nothing written/);
  expect(data(await call(client, 'get_settings', {})).fleetName).toBe(before);

  const { audit } = await import('../db/schema.js');
  const rows = await db.select().from(audit);
  expect(
    rows.some(
      (row) =>
        row.action === 'settings.write' &&
        (row.detail as { fleetName?: string } | null)?.fleetName === 'Only rehearsed',
    ),
  ).toBe(false);
  expect(
    rows.find(
      (row) =>
        row.action === 'agent.update_settings' &&
        (row.detail as { keyId?: string }).keyId === 'k-owner',
    )?.detail,
  ).toMatchObject({
    dryRun: true,
    keyId: 'k-owner',
    client: 'test/0',
  });

  const refused = await call(client, 'update_unit', { unitId: 'nowhere', name: 'x', dryRun: true });
  expect(refused.isError).toBe(true);
  expect(data(refused).dryRun).toBeUndefined();
});

it('rehearses a refused dashboard definition with the same path and hint as a real save', async () => {
  const client = await connect(keyFor('owner'));
  const definition = {
    widgets: [
      {
        layout: { x: 0, y: 0, w: 13, h: 4 },
        view: { kind: 'line' },
        query: { source: 'events', window: { from: '2026-03-01', to: '2026-03-01' } },
      },
    ],
  };
  const dry = await call(client, 'save_dashboard', {
    name: 'Rehearsed',
    definition,
    dryRun: true,
  });
  const real = await call(client, 'save_dashboard', { name: 'Rehearsed', definition });
  expect(dry.isError).toBe(true);
  expect(err(dry)).toEqual(err(real));
  expect(err(dry)).toMatchObject({
    code: 'invalid',
    error: 'widgets[0].layout.w: expected a number at most 12',
    hint: expect.stringContaining("describe_schema({ of: 'dashboard' })"),
  });
});

it('offers dryRun on every write and on no read', async () => {
  const client = await connect(keyFor('owner'));
  const { tools } = await client.listTools();
  for (const tool of tools) {
    const writes = SERVED.find((spec) => spec.name === tool.name)?.writes;
    /// The contract's flag against where the handler lives, so a write listed as a read is caught.
    expect(tool.name in WRITES, tool.name).toBe(writes);
    expect(Object.hasOwn(tool.inputSchema.properties ?? {}, 'dryRun'), tool.name).toBe(writes);
  }
});

it('refuses a day that is not on the calendar and a cursor no page ever handed out', async () => {
  const client = await connect(keyFor('viewer'));
  for (const day of ['2026-13-45', '2026-02-30', 'yesterday']) {
    const answer = await call(client, 'list_trips', { day });
    expect(answer.isError, day).toBe(true);
    expect(answer.content[0]?.text, day).toMatch(/real day|YYYY-MM-DD/);
  }
  for (const cursor of ['100000000000000000000', '-1', '1e20', 'abc']) {
    const answer = await call(client, 'list_units', { cursor });
    expect(answer.isError, cursor).toBe(true);
    expect(answer.content[0]?.text, cursor).toMatch(/nextCursor/);
  }
  expect((await call(client, 'list_units', { cursor: '0' })).isError).toBeFalsy();
  const dashboards = await call(client, 'list_dashboards', { cursor: 'abc' });
  expect(dashboards.content[0]?.text).toMatch(/nextCursor/);
  const screen = await call(client, 'run_dashboard', { dashboardId: 'dash-1', from: '2026-02-30' });
  expect(screen.content[0]?.text).toMatch(/real day/);
});

function metricKeys(value: unknown, at = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((one, i) => metricKeys(one, `${at}[${i}]`));
  }
  if (!value || typeof value !== 'object') return [];
  const obj = value as Record<string, unknown>;
  /// A report spec's field ids are identifiers, not answer fields carrying a unit.
  if (typeof obj.source === 'string' && !('id' in obj)) return [];
  return Object.entries(obj).flatMap(([key, inner]) => [
    ...(/(Kmh|Km)$/.test(key) ? [`${at}.${key}`] : []),
    ...metricKeys(inner, `${at}.${key}`),
  ]);
}

it('answers no metric-suffixed key outside a report spec field id', async () => {
  const client = await connect(keyFor('owner'));
  const found: string[] = [];
  for (const tool of SERVED) {
    const answer = await call(client, tool.name, SAMPLE[tool.name] ?? {});
    if (answer.structuredContent) {
      found.push(...metricKeys(answer.structuredContent).map((key) => `${tool.name}:${key}`));
    }
  }
  expect(found).toEqual([]);
});
