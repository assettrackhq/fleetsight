import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

process.env.FS_CONTRACT_CHECK = 'on';

const { db } = await import('../db/client.js');
const { audit, event, recording, telemetry, unitGroup, user, vehicle } = await import(
  '../db/schema.js'
);
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { listUnitGroups } = await import('../domain/fleet/unitGroups.js');
const { listUnits } = await import('../domain/fleet/units.js');
const { startRecording } = await import('../domain/media/index.js');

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
await db.insert(user).values([person('owner', 'owner'), person('operator', 'operator')]);
await db.insert(vehicle).values({ id: 'v1', ident: 'cam-old', name: 'Old van', plate: 'WA 1' });
// A camera mounted before anyone listed it: it reports with no fix, and has raised an event.
const at = new Date();
await db.insert(telemetry).values({ ident: 'cam-1', at, valid: false, satellites: 2 });
await db
  .insert(event)
  .values({ id: 'e1', key: 'e1', ident: 'cam-1', type: 'sos', occurredAt: at, receivedAt: at });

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

const send = (cookie: string, body: unknown) =>
  app.request('/v1/vehicles/import', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

type Imported = {
  lines: {
    ident: string;
    outcome: string;
    error: string | null;
    changes: string[];
    unitId: string | null;
    knocking: boolean;
  }[];
  newGroups: string[];
  applied: boolean;
};

const ROWS = [
  { ident: 'cam-1', plate: 'KR 100', group: 'Kraków' },
  { ident: 'cam-2', name: 'Van 2', cameraChannels: 4, group: 'kraków' },
  { ident: 'cam-old', plate: 'WA 1', group: 'Kraków' },
  { ident: 'cam-2', name: 'Twice' },
  { ident: 'cam-3', cameraChannels: 40 },
  { ident: ' ' },
];

it('says on a dry run what each row would do, and writes nothing', async () => {
  const res = await send(asOwner, { rows: ROWS, dryRun: true });
  expect(res.status).toBe(200);
  const dry = (await res.json()) as Imported;
  expect(dry.applied).toBe(false);
  expect(dry.newGroups).toEqual(['Kraków']);
  expect(dry.lines.map((l) => [l.outcome, l.error])).toEqual([
    ['add', null],
    ['add', null],
    ['update', null],
    ['error', 'the same ident as row 2'],
    ['error', 'channels must be a whole number from 0 to 16'],
    ['error', 'no ident'],
  ]);
  expect(dry.lines[0]?.knocking).toBe(true);
  expect(dry.lines[1]?.knocking).toBe(false);
  expect(dry.lines[2]?.changes).toEqual(['group']);
  expect(await db.select().from(vehicle)).toHaveLength(1);
  expect(await db.select().from(unitGroup)).toEqual([]);
});

it('does what the dry run said: adds, hands over, groups, and audits each unit', async () => {
  const done = (await (await send(asOwner, { rows: ROWS })).json()) as Imported;
  expect(done.applied).toBe(true);
  const added = (await listUnits('UTC')).find((u) => u.ident === 'cam-1');
  expect(added).toMatchObject({
    name: 'KR 100',
    plate: 'KR 100',
    cameraChannels: 2,
    fix: false,
    satellites: 2,
  });
  expect(done.lines[0]?.unitId).toBe(added?.id);
  expect((await db.select().from(event))[0]?.vehicleId).toBe(added?.id);
  expect((await listUnits('UTC')).find((u) => u.ident === 'cam-2')).toMatchObject({
    name: 'Van 2',
    cameraChannels: 4,
  });

  const groups = await listUnitGroups();
  expect(groups.map((g) => [g.name, g.unitIds.length])).toEqual([['Kraków', 3]]);
  const rows = (await db.select().from(audit)).filter(
    (a) => (a.detail as { via?: string } | null)?.via === 'import',
  );
  expect(rows).toHaveLength(3);
});

it('changes nothing when the same list comes again, and only what a corrected one corrects', async () => {
  const again = (await (await send(asOwner, { rows: ROWS.slice(0, 3) })).json()) as Imported;
  expect(again.lines.map((l) => l.outcome)).toEqual(['same', 'same', 'same']);
  expect(again.newGroups).toEqual([]);

  const fixed = (await (
    await send(asOwner, { rows: [{ ident: 'cam-1', plate: 'KR 101' }] })
  ).json()) as Imported;
  expect(fixed.lines[0]).toMatchObject({ outcome: 'update', changes: ['plate'] });
  expect((await listUnits('UTC')).find((u) => u.ident === 'cam-1')).toMatchObject({
    name: 'KR 100',
    plate: 'KR 101',
  });
});

it('refuses an empty list, a list over the limit, and a role without settings', async () => {
  expect((await send(asOwner, { rows: [] })).status).toBe(400);
  expect((await send(asOwner, { rows: ['cam-9'] })).status).toBe(400);
  const many = Array.from({ length: 501 }, (_, i) => ({ ident: `x${i}` }));
  expect((await send(asOwner, { rows: many })).status).toBe(400);
  expect((await send(await signIn('operator'), { rows: [{ ident: 'cam-9' }] })).status).toBe(403);
});

it('reads IDs without a protocol in canonical form and still finds a unit stored as typed', async () => {
  await db.insert(vehicle).values({ id: 'legacy', ident: '02081107399', name: 'Old name' });
  const res = await send(asOwner, {
    rows: [
      { ident: '02081107352' },
      { ident: '2081107352' },
      { ident: '02081107399', name: 'Found' },
    ],
  });
  expect(res.status).toBe(200);
  const done = (await res.json()) as Imported;
  expect(done.lines[0]).toMatchObject({ ident: '2081107352', outcome: 'add' });
  expect(done.lines[1]).toMatchObject({ error: 'the same ident as row 1' });
  expect(done.lines[2]).toMatchObject({ outcome: 'update', changes: ['name'], unitId: 'legacy' });
  const units = await listUnits('UTC');
  expect(units.find((u) => u.ident === '2081107352')).toMatchObject({ name: '2081107352' });
  expect(units.find((u) => u.ident === '02081107399')).toMatchObject({ name: 'Found' });
});

it('reads 0 cameras as none, and leaves an empty cell and a tracker as they are', async () => {
  await db.insert(vehicle).values([
    { id: 'z1', ident: 'cam-z1', name: 'Z1', cameraChannels: 4 },
    { id: 'z2', ident: 'cam-z2', name: 'Z2', cameraChannels: 4 },
    {
      id: 'z3',
      ident: '356789012349999',
      name: 'Z3',
      expectedProtocol: 'teltonika',
      cameraChannels: null,
    },
  ]);
  const ended = (await startRecording('z1', 'owner'))!;
  const kept = (await startRecording('z2', 'owner'))!;
  const rows = [
    { ident: 'cam-z1', cameraChannels: 0 },
    { ident: 'cam-z2' },
    { ident: '356789012349999', cameraChannels: 4 },
    { ident: 'cam-z4', cameraChannels: 0 },
    { ident: '356789012348888', protocol: 'teltonika', cameraChannels: 4 },
  ];
  const done = (await (await send(asOwner, { rows })).json()) as Imported;
  expect(done.lines.map((l) => [l.outcome, l.changes])).toEqual([
    ['update', ['cameraChannels']],
    ['same', []],
    ['same', []],
    ['add', []],
    ['add', []],
  ]);
  const stored = new Map(
    (await db.select().from(vehicle)).map((unit) => [unit.ident, unit.cameraChannels]),
  );
  expect(rows.map((row) => stored.get(row.ident))).toEqual([null, 4, null, null, null]);
  const recordings = await db.select().from(recording);
  expect(recordings.find((row) => row.id === ended.id)?.endedAt).toBeInstanceOf(Date);
  expect(recordings.find((row) => row.id === kept.id)?.endedAt).toBeNull();

  const again = (await (await send(asOwner, { rows })).json()) as Imported;
  expect(again.lines.map((l) => l.outcome)).toEqual(['same', 'same', 'same', 'same', 'same']);
});
