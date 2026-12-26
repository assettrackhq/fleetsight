// Every JSON read the API serves, over one seeded demo fleet at one fixed moment, kept as a file.
// It holds what the install answers rather than how: the storage under the domain and the domain's
// own layout may change freely, and the file must not. Ids and the clock are pinned so a second
// run writes the same bytes.

import { readFileSync } from 'node:fs';
import { ROUTES, type Route } from '@routly/contract';
import { expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';

let next = 0;
vi.mock('../infra/id.js', () => ({
  newId: () => {
    next += 1;
    return `id${String(next).padStart(6, '0')}`;
  },
  newLowerId: () => {
    next += 1;
    return `id${String(next).padStart(6, '0')}`;
  },
}));
const NOW = new Date('2026-06-15T15:30:00Z');
vi.useFakeTimers({ toFake: ['Date'], now: NOW });

const { db } = await import('../db/client.js');
const {
  commandTemplate,
  commandTemplateRun,
  commandTemplateTarget,
  interval,
  reportSchedule,
  timeAlert,
  timeOccurrence,
  unitCommand,
  user,
  vehicle,
  zone,
  zoneGroup,
  zoneGroupZone,
} = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { fillDemo } = await import('../demo/index.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: await hashPassword(PASSWORD),
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};

/// A second person, so the order /v1/users answers in is held too.
const viewer: User = {
  ...owner,
  id: 'u-viewer',
  email: 'viewer@example.com',
  name: 'Vera Viewer',
  role: 'viewer',
};

await db.insert(user).values([owner, viewer]);
await fillDemo({ units: 3, days: 2, seed: 7 });
/// A zone far from the roads, in a group, so the zone group reads have a row. Written past the
/// route, whose id is a random UUID.
await db.insert(zone).values({
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Far yard',
  kind: 'circle',
  centerLat: -45,
  centerLon: 170,
  radiusM: 300,
  colour: '#336699',
  createdAt: NOW,
  updatedAt: NOW,
});
await db.insert(zoneGroup).values({ id: 'zgr-golden', name: 'Yards', createdAt: NOW });
await db
  .insert(zoneGroupZone)
  .values({ groupId: 'zgr-golden', zoneId: '00000000-0000-4000-8000-000000000001' });
const goldenUnit = (await db.select().from(vehicle).orderBy(vehicle.id).limit(1))[0]!;
const goldenActors = { ownerId: owner.id, ownerName: owner.name };
// A retained refusal reads beside the queue's success history without dispatching a real device.
await db.insert(commandTemplate).values({
  id: 'command-template-golden',
  name: 'Reboot the recorder',
  profile: 'Another model',
  command: 'reboot',
  protocol: 'jt808',
  createdBy: owner.id,
  createdByName: owner.name,
  ...goldenActors,
  createdAt: NOW,
  updatedAt: NOW,
});
await db.insert(commandTemplateRun).values({
  id: 'command-run-golden',
  templateId: 'command-template-golden',
  templateRevision: 1,
  templateName: 'Reboot the recorder',
  profile: 'Another model',
  unitIds: [goldenUnit.id],
  actorId: owner.id,
  actorName: owner.name,
  command: 'reboot',
  protocol: 'jt808',
  properties: {},
  createdAt: NOW,
});
await db.insert(commandTemplateTarget).values({
  id: 'command-target-golden',
  runId: 'command-run-golden',
  unitId: goldenUnit.id,
  unitName: goldenUnit.name,
  protocol: goldenUnit.protocol,
  compatible: false,
  refusal: `${goldenUnit.name} is model ${goldenUnit.model}, not Another model. No command was sent.`,
});
const app = buildApp(deps());

// Deterministic saved pending snapshots give the clock reads a real letter without sending mail.
await db.insert(timeAlert).values({
  id: 'clock-golden',
  name: 'Monday office note',
  wallTime: '09:00',
  days: [1],
  subject: 'Monday office note',
  body: 'The office opens at 09:00. {unit} is literal text.',
  recipientIds: ['u-owner'],
  createdBy: 'u-owner',
  createdAt: NOW,
  updatedAt: NOW,
});
await db.insert(timeOccurrence).values({
  id: 'occurrence-golden',
  alertId: 'clock-golden',
  alertName: 'Monday office note',
  wall: '2026-06-22T09:00',
  zone: 'UTC',
  scheduledAt: new Date('2026-06-22T09:00:00Z'),
  subject: 'Monday office note',
  body: 'The office opens at 09:00. {unit} is literal text.',
  recipients: [
    {
      userId: 'u-owner',
      name: 'Olga Owner',
      email: 'owner@example.com',
      role: 'owner',
      status: 'pending',
    },
  ],
  result: 'Waiting for the scheduled organisation-zone wall time.',
  createdAt: NOW,
  updatedAt: NOW,
});

await db.insert(reportSchedule).values({
  id: 'schedule-golden',
  reportId: 'trips',
  cadence: 'daily',
  atTime: '09:00',
  zone: 'UTC',
  zoneSource: 'organization',
  recipientIds: ['u-owner'],
  enabled: false,
  principalId: owner.id,
  principalName: owner.name,
  createdBy: owner.id,
  createdByName: owner.name,
  updatedBy: owner.id,
  updatedByName: owner.name,
  createdAt: NOW,
  updatedAt: NOW,
});

/// JSON reads only: an `opaque` route is answered by something else and a `file` route by bytes.
const READS = ROUTES.filter(
  (r: Route) => r.method === 'get' && r.kind !== 'opaque' && r.kind !== 'file',
);

async function read(path: string, cookie: string) {
  const res = await app.request(path, { headers: { cookie } });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: res.status, body };
}

/// The first id a list answer carries, so a route with a path parameter is read for a row that
/// exists. A row may wrap its record one level down, as `/v1/events` does with `{ event }`.
function firstId(answer: unknown): string | undefined {
  const rows = Object.values((answer ?? {}) as object).find(Array.isArray);
  const row = rows?.[0] as Record<string, unknown> | undefined;
  const inner = row && Object.values(row).find((v) => typeof v === 'object' && v && 'id' in v);
  const id = row?.id ?? (inner as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' ? id : undefined;
}

const DAY = NOW.toISOString().slice(0, 10);
const FROM = `${DAY}T00:00:00.000Z`;
const TO = NOW.toISOString();

/// The query each parameterised read needs; those that name a trip or a group are filled in once it
/// is known.
const QUERY: Record<string, string> = {
  '/v1/vehicles/{id}/trips': `day=${DAY}`,
  '/v1/vehicles/{id}/track': `from=${FROM}&to=${TO}`,
  '/v1/vehicles/{id}/messages': `from=${FROM}&to=${TO}`,
  '/v1/vehicles/{id}/sensors/series': `from=${FROM}&to=${TO}`,
  '/v1/vehicles/{id}/days': `from=${DAY}&to=${DAY}`,
};

/// A `createdAt` or `updatedAt` the database's own default filled reads the real clock, which the
/// fake timers do not reach, so such a moment is replaced by a placeholder. Every other moment the
/// code computed from the pinned clock, and is held as it is. A zone made through the domain, as the
/// demo's depots are, has a random UUID, so each is named by the order it first appears in.
function settled(json: string, intervals: Map<string, string>) {
  const uuids = new Map<string, string>();
  return json
    .replace(/"(id\d{6})"/g, (all, id: string) => {
      const name = intervals.get(id);
      return name ? `"${name}"` : all;
    })
    .replace(
      /"(createdAt|updatedAt)": "(\d{4}-\d\d-\d\dT[\d:.]+Z)"/g,
      (all, key: string, at: string) => (new Date(at) > NOW ? `"${key}": "<database clock>"` : all),
    )
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, (uuid) => {
      if (uuid.startsWith('00000000-')) return uuid;
      if (!uuids.has(uuid)) uuids.set(uuid, `<uuid ${uuids.size + 1}>`);
      return uuids.get(uuid) ?? uuid;
    });
}

/// Units are recomputed side by side and give way to each other by the real clock, so which unit's
/// trips take the lower ids changes from run to run. An interval is therefore named by its kind, unit
/// and beginning; every other id is asked for one after another and is held as it is.
async function intervalNames(): Promise<Map<string, string>> {
  const rows = await db.select().from(interval);
  const names = new Map(
    rows.map((r) => [r.id, `<${r.type} of ${r.vehicleId} from ${r.begin.toISOString()}>`]),
  );
  expect(new Set(names.values()).size).toBe(rows.length);
  return names;
}

function bodyOf(answer: unknown): unknown {
  return (answer as { body?: unknown } | undefined)?.body;
}

/// Object keys in sorted order: a JSON object has none of its own, and jsonb keeps its keys in an
/// order of its own choosing, so the file holds the answer and not the order storage handed it back.
const sortedKeys = (_key: string, value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value;

it('answers every JSON read over the demo fleet as it always has', async () => {
  const signIn = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: owner.email, password: PASSWORD }),
  });
  const cookie = signIn.headers.get('set-cookie');
  if (!cookie) throw new Error('sign-in set no cookie');
  // The demo keeps no dashboard, so one is made from a template for its reads to have a row.
  const made = await app.request('/v1/dashboards/templates/driving-week', {
    method: 'POST',
    headers: { cookie },
  });
  if (made.status !== 201) throw new Error(`no dashboard made: ${made.status}`);
  // Nor any alert: an install starts with none.
  const alerted = await app.request('/v1/alerts', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Speeding',
      level: 'high',
      trigger: { kind: 'speed', test: 'above', above: 90 },
      actions: [{ kind: 'task', assignee: null, note: '{unit} at {speed}' }],
    }),
  });
  if (alerted.status !== 201) throw new Error(`no alert made: ${alerted.status}`);
  // Nor any tachograph file: the sample card that ships with the parser.
  const filed = await app.request('/v1/tacho/files?name=card.ddd', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/octet-stream' },
    body: readFileSync(new URL('../domain/tacho/fixtures/card-gen1.ddd', import.meta.url)),
  });
  if (filed.status !== 201) throw new Error(`no tachograph file kept: ${filed.status}`);

  const answers: Record<string, unknown> = {};
  for (const route of READS.filter((r) => !r.path.includes('{'))) {
    answers[route.path] = await read(route.path, cookie);
  }
  // The push key is a keypair the install makes on first start, so only its presence is held.
  const push = answers['/v1/push/key'] as { body: { key?: string } };
  if (!push.body.key) throw new Error('the install served no push key');
  push.body.key = '<generated on first start>';

  const ids: Record<string, string | undefined> = {
    vehicles: firstId(bodyOf(answers['/v1/vehicles'])),
    events: firstId(bodyOf(answers['/v1/events'])),
    media: firstId(bodyOf(answers['/v1/media'])),
    dashboards: firstId(bodyOf(answers['/v1/dashboards'])),
    reports: firstId(bodyOf(answers['/v1/reports/saved'])),
    commands: firstId(bodyOf(answers['/v1/commands/templates'])),
    'command-runs': firstId(bodyOf(answers['/v1/commands/templates/results'])),
    zones: firstId(bodyOf(answers['/v1/zones'])),
    alerts: firstId(bodyOf(answers['/v1/alerts'])),
    drivers: firstId(bodyOf(answers['/v1/drivers'])),
    tacho: firstId(bodyOf(answers['/v1/tacho/files'])),
    'sensor-templates': 'eh26',
    'time-alerts': 'clock-golden',
    // A device code is random and lives minutes, so the file holds the answer to one nobody asked for.
    device: 'BCDF-GHJK',
  };
  // The unit read is the first one that drove on the pinned day, so its trip reads have a trip.
  let begin: string | undefined;
  for (const unit of (bodyOf(answers['/v1/vehicles']) as { vehicles: { id: string }[] }).vehicles) {
    const trips = await read(`/v1/vehicles/${unit.id}/trips?day=${DAY}`, cookie);
    begin = (trips.body as { trips?: { begin?: string }[] }).trips?.[0]?.begin;
    if (begin) {
      ids.vehicles = unit.id;
      break;
    }
  }
  if (!begin) throw new Error('the demo drove no trip on the pinned day');
  // The read sweep follows the unit with that day's first trip, which is not always the lowest id.
  await db.insert(unitCommand).values({
    id: 'command-note-golden',
    vehicleId: ids.vehicles ?? goldenUnit.id,
    name: 'device.message',
    properties: { text: 'Morning dispatch note', driverId: 'driver-golden' },
    createdAt: NOW,
    expiresAt: new Date('2026-06-16T15:30:00.000Z'),
  });
  const found: Record<string, string> = {
    '/v1/vehicles/{id}/trips/thread': `begin=${begin}`,
    '/v1/sensor-templates/{id}/apply': `groupId=${firstId(bodyOf(answers['/v1/unit-groups']))}`,
  };
  for (const route of READS.filter((r) => r.path.includes('{'))) {
    const area = route.path.endsWith('/results/{id}')
      ? 'command-runs'
      : (route.path.split('/')[2] ?? '');
    const id = ids[area];
    if (!id) throw new Error(`no ${area} row to read ${route.path} for`);
    const path = route.path.replace(/\{\w+\}/, id);
    if (path.includes('{')) throw new Error(`${route.path} takes more than one parameter`);
    const query = found[route.path] ?? QUERY[route.path] ?? '';
    answers[route.path] = await read(`${path}?${query}`, cookie);
  }

  await expect(
    settled(JSON.stringify(answers, sortedKeys, 2), await intervalNames()),
  ).toMatchFileSnapshot('./__golden__/reads.json');
});
