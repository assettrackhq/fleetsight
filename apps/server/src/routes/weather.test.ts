// Kept weather on its way out: the card, the incident package, an event made from a recording, a
// report with its files, and MCP. Each names the source, and none of them asks it.
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { storedEvent, WEATHER_CREDITS } from '@routly/contract';
import { afterAll, expect, it, vi } from 'vitest';
import type { ApiKey } from '../db/schema.js';

const { db } = await import('../db/client.js');
const { event, recording, user, vehicle } = await import('../db/schema.js');
const { keyCeiling } = await import('../access/apikey.js');
const { runReport } = await import('../domain/dashboards/index.js');
const { searchEvents } = await import('../domain/events/index.js');
const { canonical, incidentPackage } = await import('../domain/media/incident.js');
const { saveAsEvent } = await import('../domain/media/recordings.js');
const { createFleetMcpServer } = await import('../mcp/server.js');
const { render } = await import('../reports/render.js');

const asked = vi.fn(async () => new Response(null, { status: 503 }));
vi.stubGlobal('fetch', asked);
afterAll(() => expect(asked).not.toHaveBeenCalled());

const CREDIT = WEATHER_CREDITS['met-norway'];
const DAY = '2026-12-20';
const RAW = ['weatherAt', 'temperatureC', 'precipitationMm', 'iceRisk', 'weatherSource'];
const FAHRENHEIT = { speed: 'mph', distance: 'mi', volume: 'l', temperature: 'f' } as const;

await db.insert(user).values({
  id: 'u-f',
  email: 'f@fleet.se',
  name: 'Fay',
  role: 'owner',
  passwordHash: 'x',
  measurement: FAHRENHEIT,
});
await db.insert(vehicle).values({ id: 'veh-1', ident: 'cam-1', name: 'Van A' });
const row = (id: string, temperatureC: number | null, iceRisk = false) => ({
  id,
  key: id,
  ident: 'cam-1',
  vehicleId: 'veh-1',
  type: 'harsh_brake',
  occurredAt: new Date(`${DAY}T10:20:00Z`),
  receivedAt: new Date(`${DAY}T10:21:00Z`),
  ...(temperatureC === null
    ? {}
    : {
        weatherAt: new Date(`${DAY}T10:00:00Z`),
        temperatureC,
        precipitationMm: 0.4,
        iceRisk,
        weatherSource: 'met-norway' as const,
      }),
});
await db.insert(event).values([row('cold', -2, true), row('mild', 10), row('unknown', null)]);

/// What these tests read of an MCP answer, whichever tool gave it.
type Answered = {
  event: { weather: unknown };
  rows: { event: { weather: { temperature: number } | null }; temperature: number }[];
  columns: unknown[];
  units: unknown;
  credits: unknown;
  spec: { filter: { value: number }[] };
};

const WEATHER = {
  at: `${DAY}T10:00:00.000Z`,
  temperature: -2,
  precipitation: 0.4,
  iceRisk: true,
  credit: CREDIT,
};

it('a card has the weather as one object, or null when it is not known', async () => {
  const { events } = await searchEvents({ from: DAY, to: DAY }, 'UTC');
  const by = Object.fromEntries(events.map((one) => [one.event.id, one.event]));
  expect(by.cold?.weather).toEqual(WEATHER);
  expect(by.unknown?.weather).toBeNull();
  for (const key of RAW) expect(by.cold).not.toHaveProperty(key);
});

it('an incident package has it under its digest, and none of the columns behind it', async () => {
  const read = async (id: string) =>
    JSON.parse(JSON.stringify(await incidentPackage(id, { id: 'u-f', name: 'Fay' })));
  const { manifest, digest } = await read('cold');
  expect(manifest.event.weather).toEqual(WEATHER);
  for (const key of RAW) expect(manifest.event).not.toHaveProperty(key);
  expect(createHash('sha256').update(canonical(manifest)).digest('hex')).toBe(digest);
  expect((await read('unknown')).manifest.event.weather).toBeNull();
});

it('an event made from a recording answers as the contract says', async () => {
  const [made] = await db
    .insert(recording)
    .values({ id: 'rec-1', vehicleId: 'veh-1', ident: 'cam-1', startedAt: new Date(), by: 'Fay' })
    .returning();
  const answer = JSON.parse(JSON.stringify(await saveAsEvent(made!)));
  expect(storedEvent.parse(answer).weather).toBeNull();
});

const run = async (spec: object) => {
  const answer = await runReport(
    { spec: { source: 'events', ...spec }, from: DAY, to: DAY },
    'UTC',
  );
  if ('error' in answer) throw new Error(answer.error);
  return answer;
};
const COUNT = [{ field: 'events', agg: 'sum', as: 'events' }];

it('a report shows the fields, blank where not known, and credits them in every form', async () => {
  const answer = await run({
    columns: ['temperatureC', 'precipitationMm', 'iceRisk'],
    sort: [{ by: 'temperatureC' }],
  });
  const shown = answer.rows.map((one) => [one.temperatureC, one.precipitationMm, one.iceRisk]);
  expect(shown).toContainEqual([-2, 0.4, 'yes']);
  expect(shown).toContainEqual([10, 0.4, 'no']);
  expect(shown).toContainEqual([undefined, undefined, undefined]);
  expect(answer.columns[0]?.shape).toBe('celsius');
  expect(answer.credits).toEqual([CREDIT]);

  const line = `${CREDIT.text}: ${CREDIT.source} (${CREDIT.licence})`;
  const csv = render(answer, 'csv', FAHRENHEIT);
  expect(csv).toContain('Temperature (°F),Precipitation (mm),Ice risk');
  expect(csv).toContain('28.4,0.4,yes');
  expect(csv.trimEnd().split('\r\n').at(-1)).toBe(line);
  expect(render(answer, 'md').split('\n').slice(-2)).toEqual(['', line]);
});

it('a report groups by ice risk, averages and filters, and does not take unknown for 0 °C', async () => {
  const grouped = await run({
    groupBy: [{ field: 'iceRisk' }],
    metrics: [...COUNT, { field: 'temperatureC', agg: 'avg', as: 'mean' }],
  });
  expect(grouped.rows).toContainEqual({ iceRisk: 'yes', events: 1, mean: -2 });
  expect(grouped.rows).toContainEqual({ iceRisk: 'no', events: 1, mean: 10 });
  expect(grouped.rows).toContainEqual({ events: 1 });
  expect(grouped.credits).toEqual([CREDIT]);

  const cool = await run({
    filter: [{ field: 'temperatureC', op: '<', value: 5 }],
    metrics: COUNT,
  });
  expect(cool.rows).toEqual([{ events: 1 }]);
  expect(cool.credits).toEqual([CREDIT]);
});

it('a report that reads no weather holds none and credits nobody', async () => {
  const answer = await run({ columns: ['type'] });
  expect(answer.credits).toEqual([]);
  for (const one of answer.rows) for (const key of RAW) expect(one).not.toHaveProperty(key);
  expect(render(answer, 'csv')).not.toContain('MET Norway');
});

it('MCP answers in the unit of the key owner, reads a filter in it, and keeps the credit', async () => {
  const key: ApiKey = {
    id: 'k-f',
    name: 'Fay key',
    role: 'owner',
    prefix: 'fsk_abcdefgh',
    hash: 'hash',
    ownerUserId: 'u-f',
    createdBy: 'Fay',
    createdAt: new Date(0),
    lastUsedAt: null,
    revokedAt: null,
    ranges: [],
    countries: [],
    countriesSeen: [],
    noticesDue: [],
    actions: keyCeiling('owner'),
    expiresAt: null,
  };
  const client = new Client({ name: 'test', version: '0' });
  const [near, far] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(near), createFleetMcpServer({ key }).connect(far)]);
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })).structuredContent as Answered;

  const one = await call('get_event', { eventId: 'cold' });
  expect(one.event.weather).toEqual({ ...WEATHER, temperature: 28.4 });
  expect(one.units).toEqual({ temperature: '°F' });
  const listed = await call('list_events', { from: DAY, to: DAY, fields: ['event.weather'] });
  expect(listed.rows.map((r) => r.event.weather?.temperature ?? null).sort()).toEqual(
    [28.4, 50, null].sort(),
  );
  expect(listed.units).toEqual({ temperature: '°F' });

  const spec = {
    source: 'events',
    columns: ['temperatureC'],
    filter: [{ field: 'temperatureC', op: '<', value: 32 }],
  };
  const ran = await call('run_report', { spec, from: DAY, to: DAY });
  expect(ran.rows.map((r) => r.temperature)).toEqual([28.4]);
  expect(ran.columns).toMatchObject([{ key: 'temperature', label: 'Temperature (°F)' }]);
  expect(ran.units).toEqual({ temperature: '°F' });
  expect(ran.credits).toEqual([CREDIT]);

  const saved = await call('save_report', { name: 'Frost', spec });
  expect(saved.spec.filter[0]?.value).toBeCloseTo(32);
});
