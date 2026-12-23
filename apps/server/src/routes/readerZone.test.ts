// Whose midnight a signed-in person's days begin at. Every route the contract marks `readerZone` has
// a probe here, so a new one cannot skip the check, and what must not follow the header is held too.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROUTES, TIME_ZONE_HEADER } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import { softAuthenticator } from '../access/softAuthenticator.js';

process.env.FS_CONSOLE_URL = 'https://fleet.example.com';

/// Late enough that Tokyo is already on the 12th while UTC is on the 11th.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T16:00:00Z') });

const { db } = await import('../db/client.js');
const { apiRequest, audit, event, interval, media, setting, telemetry, user, vehicle } =
  await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { issueKey } = await import('../cli/commands.js');
const { updateSettings } = await import('../domain/settings/index.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const TOKYO = 'Asia/Tokyo';
/// The evening of the 10th in UTC, the morning of the 11th in Tokyo.
const EVENING = new Date('2026-12-10T20:00:00Z');
const DAY = '2026-12-11';
const PASSWORD = 'a password long enough';

await db.insert(user).values({
  id: 'u1',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
});
await db.insert(vehicle).values({ id: 'v1', ident: 'cam-1', name: 'Van Alpha' });
await db.insert(telemetry).values({ ident: 'cam-1', at: EVENING, lat: 52.2, lon: 21 });
await db.insert(interval).values([
  {
    id: 'i1',
    vehicleId: 'v1',
    type: 'trip',
    begin: EVENING,
    end: new Date('2026-12-10T21:00:00Z'),
    metrics: { distance: 40 },
  },
  {
    id: 'i2',
    vehicleId: 'v1',
    type: 'trip',
    begin: new Date('2026-12-11T05:00:00Z'),
    end: new Date('2026-12-11T06:00:00Z'),
    metrics: { distance: 7 },
  },
]);
await db.insert(event).values({
  id: 'ev1',
  key: 'ev1',
  ident: 'cam-1',
  vehicleId: 'v1',
  lat: 57.7,
  lon: 11.97,
  type: 'harsh_brake',
  onBoard: true,
  occurredAt: EVENING,
  receivedAt: EVENING,
});
await db.insert(media).values({
  id: 'm1',
  key: 'm1',
  ident: 'cam-1',
  vehicleId: 'v1',
  kind: 'clip',
  source: 'sd',
  channel: 1,
  startedAt: EVENING,
  durationMs: 20_000,
  sizeBytes: 5,
  status: 'ready',
  storageKey: 'm1.mp4',
  contentType: 'video/mp4',
  fileName: 'm1.mp4',
});
await db.insert(apiRequest).values({
  id: 'r1',
  at: EVENING,
  keyId: 'k-gone',
  name: 'list_units',
  result: 'ok',
  ms: 5,
});
await db.insert(audit).values({ id: 'a1', at: EVENING, action: 'probe.row', target: 'x' });

const app = buildApp(deps());
const key = await issueKey('Agent', 'owner@example.com');

const signedInWith = (zone?: string) =>
  app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(zone ? { [TIME_ZONE_HEADER]: zone } : {}) },
    body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
  });
const cookie = (await signedInWith()).headers.get('set-cookie')!.split(';')[0]!;

async function ask(method: string, path: string, zone?: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: {
      cookie,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(zone ? { [TIME_ZONE_HEADER]: zone } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  expect(res.status, `${method} ${path}`).toBeLessThan(300);
  return res;
}
// biome-ignore lint/suspicious/noExplicitAny: each probe reads its own route's answer
const json = async (...asked: Parameters<typeof ask>): Promise<any> => (await ask(...asked)).json();

const TRIPS = {
  source: 'trips',
  columns: ['unit', 'day', 'began', 'distanceKm'],
  sort: [{ by: 'began', dir: 'asc' }],
};
const SCREEN = {
  parameters: { from: DAY, to: DAY },
  widgets: [
    {
      id: 'w1',
      layout: { x: 0, y: 0, w: 6, h: 4 },
      view: { kind: 'table' },
      query: { ...TRIPS, window: { from: DAY, to: DAY } },
    },
  ],
};
const rowsOf = (ran: { widgets: { answer: { rows: unknown[] } }[] }) =>
  ran.widgets[0]!.answer.rows.length;

const screen = await json('POST', '/v1/dashboards', undefined, {
  name: 'Trips',
  definition: SCREEN,
});

const device = softAuthenticator('https://fleet.example.com');
await json('POST', '/v1/auth/passkeys', undefined, {
  name: 'Phone',
  answer: device.create(
    await json('POST', '/v1/auth/passkeys/start', undefined, { password: PASSWORD }),
  ),
});

/// What each marked route says that depends on the zone: in Tokyo, then in UTC.
const PROBES: Record<string, [(zone?: string) => Promise<unknown>, unknown, unknown]> = {
  'post /v1/auth/sign-in': [
    async (z) =>
      ((await (await signedInWith(z)).json()) as { readerTimezone: string }).readerTimezone,
    TOKYO,
    'UTC',
  ],
  'post /v1/auth/sign-in/passkey': [
    async (z) => {
      const asked = await json('POST', '/v1/auth/sign-in/passkey/start');
      const answer = device.get(asked);
      return (await json('POST', '/v1/auth/sign-in/passkey', z, { answer })).readerTimezone;
    },
    TOKYO,
    'UTC',
  ],
  'get /v1/auth/me': [
    async (z) => (await json('GET', '/v1/auth/me', z)).readerTimezone,
    TOKYO,
    'UTC',
  ],
  'put /v1/auth/profile': [
    async (z) =>
      (await json('PUT', '/v1/auth/profile', z, { firstName: 'Olga', lastName: 'Owner' }))
        .readerTimezone,
    TOKYO,
    'UTC',
  ],
  'get /v1/events': [
    async (z) => (await json('GET', `/v1/events?from=${DAY}&to=${DAY}`, z)).total,
    1,
    0,
  ],
  'get /v1/events/counts': [
    async (z) => (await json('GET', `/v1/events/counts?from=${DAY}&to=${DAY}`, z)).new,
    1,
    0,
  ],
  'get /v1/events/hotspots': [
    async (z) => (await json('GET', `/v1/events/hotspots?from=${DAY}&to=${DAY}`, z)).events,
    1,
    0,
  ],
  'get /v1/media': [
    async (z) => (await json('GET', `/v1/media?from=${DAY}&to=${DAY}`, z)).total,
    1,
    0,
  ],
  'get /v1/audit': [
    async (z) => (await json('GET', `/v1/audit?action=probe&from=${DAY}&to=${DAY}`, z)).total,
    1,
    0,
  ],
  'get /v1/api-requests': [
    async (z) => (await json('GET', `/v1/api-requests?from=${DAY}&to=${DAY}`, z)).total,
    1,
    0,
  ],
  /// Today began in Tokyo after both trips ended.
  'get /v1/vehicles': [
    async (z) => (await json('GET', '/v1/vehicles', z)).vehicles[0].distanceTodayKm,
    0,
    7,
  ],
  'get /v1/vehicles/{id}': [
    async (z) => (await json('GET', '/v1/vehicles/v1', z)).distanceTodayKm,
    0,
    7,
  ],
  'get /v1/vehicles/{id}/trips': [
    async (z) => (await json('GET', `/v1/vehicles/v1/trips?day=${DAY}`, z)).trips.length,
    2,
    1,
  ],
  'get /v1/vehicles/{id}/days': [
    async (z) => (await json('GET', `/v1/vehicles/v1/days?from=${DAY}&to=${DAY}`, z)).days[0],
    { day: DAY, messages: 1, trips: 2, events: 1, media: 1 },
    { day: DAY, messages: 0, trips: 1, events: 0, media: 0 },
  ],
  'post /v1/reports/run': [
    async (z) =>
      (await json('POST', '/v1/reports/run', z, { spec: TRIPS, from: DAY, to: DAY })).rows.map(
        (row: { day: string; began: string }) => `${row.day} ${row.began}`,
      ),
    [`${DAY} 2026-12-10 20:00`, `${DAY} 2026-12-11 05:00`],
    [`${DAY} 2026-12-11 05:00`],
  ],
  'post /v1/dashboards/run': [
    async (z) => rowsOf(await json('POST', '/v1/dashboards/run', z, { definition: SCREEN })),
    2,
    1,
  ],
  /// A named span is counted back from today, the 12th in Tokyo.
  'post /v1/dashboards/{id}/run': [
    async (z) => [
      rowsOf(await json('POST', `/v1/dashboards/${screen.id}/run`, z, { range: 'yesterday' })),
      rowsOf(await json('POST', `/v1/dashboards/${screen.id}/run`, z, { range: 'today' })),
    ],
    [2, 0],
    [1, 1],
  ],
  'post /v1/dashboards/templates/{id}': [
    async (z) =>
      (await json('POST', '/v1/dashboards/templates/safety-week', z, {})).definition.parameters.to,
    '2026-12-12',
    DAY,
  ],
};

beforeEach(async () => {
  await db.delete(setting).where(eq(setting.key, 'timezone'));
});

it('probes every route the contract marks', () => {
  const marked = ROUTES.filter((r) => r.readerZone).map((r) => `${r.method} ${r.path}`);
  expect(Object.keys(PROBES).sort()).toEqual(marked.sort());
});

it.each(Object.entries(PROBES))('%s reads days in the reader’s zone', async (_, probe) => {
  const [run, tokyo, utc] = probe;
  expect(await run(TOKYO), 'the browser’s zone').toEqual(tokyo);
  expect(await run(), 'no header').toEqual(utc);
  expect(await run('Mars/Olympus'), 'an unknown zone').toEqual(utc);
  expect(await run('+09:00'), 'an offset is no zone').toEqual(utc);

  await updateSettings({ timezone: 'UTC' });
  expect(await run(TOKYO), 'UTC chosen').toEqual(utc);
  await updateSettings({ timezone: TOKYO });
  expect(await run('America/New_York'), 'Tokyo chosen').toEqual(tokyo);
});

it('writes a report file on the clock of the zone it names', async () => {
  const file = async (format: string, zone?: string) =>
    (
      await ask('POST', `/v1/reports/run?format=${format}`, zone, {
        spec: TRIPS,
        from: DAY,
        to: DAY,
      })
    ).text();
  expect((await file('csv', TOKYO)).split('\r\n').slice(0, 3)).toEqual([
    'Unit,Day (Asia/Tokyo),Began (Asia/Tokyo),Distance (km)',
    'Van Alpha,2026-12-11,2026-12-11 05:00,40',
    'Van Alpha,2026-12-11,2026-12-11 14:00,7',
  ]);
  expect(await file('md', TOKYO)).toContain('| Began (Asia/Tokyo) |');
  expect(await file('md', TOKYO)).toContain('| 2026-12-11 05:00 |');
  expect(await file('csv')).toContain('Van Alpha,2026-12-11,2026-12-11 05:00,7');
  expect(await file('csv')).toContain('Began (UTC)');
});

it('tells a zone never set from UTC somebody chose, and records the choice as the zone', async () => {
  expect(await json('GET', '/v1/settings')).toMatchObject({ timezone: 'UTC', timezoneSet: false });
  expect((await json('GET', '/v1/auth/me', TOKYO)).organizationTimezone).toBeNull();

  /// `timezoneSet` is an answer: sent on its own it changes nothing.
  await json('PUT', '/v1/settings', undefined, { timezoneSet: true });
  expect(await json('GET', '/v1/settings')).toMatchObject({ timezoneSet: false });

  const saved = await json('PUT', '/v1/settings', undefined, { timezone: 'UTC' });
  expect(saved).toMatchObject({ timezone: 'UTC', timezoneSet: true });
  expect(await json('GET', '/v1/settings')).toMatchObject({ timezone: 'UTC', timezoneSet: true });
  expect((await json('GET', '/v1/auth/me', TOKYO)).organizationTimezone).toBe('UTC');
  const rows = await db.select().from(audit).where(eq(audit.action, 'settings.write'));
  expect(rows.map((row) => row.detail)).toEqual([{ fields: ['timezone'] }]);
});

/// The routes that are not marked, over the same data: nothing they answer may move with the header.
it('leaves every other JSON read alone', async () => {
  const others = ROUTES.filter(
    (r) => r.method === 'get' && !r.readerZone && r.kind === undefined && !r.path.includes('/sync'),
  );
  const read = async (path: string, zone?: string) => {
    const res = await app.request(path, {
      headers: { cookie, ...(zone ? { [TIME_ZONE_HEADER]: zone } : {}) },
    });
    return { path, status: res.status, body: await res.text() };
  };
  for (const { path } of others) {
    const id = path.startsWith('/v1/events') ? 'ev1' : path.startsWith('/v1/media') ? 'm1' : 'v1';
    const filled = `${path.replace(/\{\w+\}/g, id)}?from=${DAY}&to=${DAY}&day=${DAY}`;
    expect(await read(filled, TOKYO)).toEqual(await read(filled));
  }
});

it('keeps tachograph days in the organization’s zone', async () => {
  const driver = await json('POST', '/v1/drivers', undefined, { name: 'Dana' });
  const path = `/v1/tacho/drivers/${driver.id}/compliance?from=${DAY}&to=${DAY}`;
  const asked = await json('GET', path, TOKYO);
  expect(asked.timeZone).toBe('UTC');
  expect(asked).toEqual(await json('GET', path));
});

it.each(['live', 'snapshot'])('answers a %s link in the organization’s zone', async (mode) => {
  const made = await json('POST', `/v1/dashboards/${screen.id}/share`, TOKYO, { mode });
  const res = await app.request(`/v1/shared/${made.token}/open`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [TIME_ZONE_HEADER]: TOKYO },
    body: JSON.stringify({ password: made.password }),
  });
  expect(res.status).toBe(200);
  expect(rowsOf((await res.json()) as Parameters<typeof rowsOf>[0])).toBe(1);
});

it('answers an agent in the organization’s zone and does not tell it of an unset one', async () => {
  const call = async (name: string, args: unknown, zone?: string) => {
    const res = await app.request('/v1/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key.token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(zone ? { [TIME_ZONE_HEADER]: zone } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    expect(res.status).toBe(200);
    const said = await res.text();
    expect(said, name).not.toContain('"isError":true');
    return said.replace(/\\?"ranAt\\?":\\?"[^"]*"/g, '');
  };
  for (const [name, args] of [
    ['list_trips', { unitId: 'v1', day: DAY }],
    ['list_events', { from: DAY, to: DAY }],
    ['get_unit', { unitId: 'v1' }],
    ['get_fleet_digest', {}],
    ['run_dashboard', { dashboardId: screen.id }],
    ['get_settings', {}],
  ] as const)
    expect(await call(name, args, TOKYO), name).toBe(await call(name, args));
  expect(await call('get_settings', {})).not.toContain('timezoneSet');
});

it('writes the packages the same whoever downloads them', async () => {
  const unpacked = async (path: string, file: string, zone?: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'zone-'));
    writeFileSync(
      join(dir, 'p.zip'),
      Buffer.from(await (await ask('GET', path, zone)).arrayBuffer()),
    );
    execFileSync('unzip', ['-q', 'p.zip'], { cwd: dir });
    return readFileSync(join(dir, file), 'utf8');
  };
  const story = '/v1/media/m1/package';
  expect(await unpacked(story, 'index.csv', TOKYO)).toBe(await unpacked(story, 'index.csv'));
  const report = JSON.parse(await unpacked('/v1/events/ev1/package', 'report.json', TOKYO));
  expect(report.manifest.install.timezone).toBe('UTC');
  expect(report.manifest.event.occurredAt).toBe(EVENING.toISOString());
});
