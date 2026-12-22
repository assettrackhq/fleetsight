// The tachograph archive through buildApp(), so the drift check holds every answer to the contract.
// The files are the anonymised samples in domain/tacho/fixtures (MIT, Way Data Technologies Oy).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const { audit, driverAssignment, tachoLock, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { recordSessions } = await import('../domain/tacho/match.js');

const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, '../domain/tacho/fixtures', name));
const CARD_GEN1 = fixture('card-gen1.ddd');
const CARD_GEN2 = fixture('card-gen2.ddd');
const VIN = 'WDB9634031L123456';
/// The sample VU file with its masked VIN written over by a real-looking one, so it can match.
const VU = (() => {
  const bytes = Buffer.from(fixture('vu-gen1.ddd'));
  bytes.write(VIN, 390, 'latin1');
  return bytes;
})();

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
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db.insert(user).values([person('operator', 'operator'), person('viewer', 'viewer')]);
await db.insert(vehicle).values([
  { id: 'u-truck', ident: 'u-truck', name: 'Truck', vin: VIN },
  { id: 'u-van', ident: 'u-van', name: 'Van' },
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
const asOperator = await signIn('operator');
const asViewer = await signIn('viewer');
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const upload = (bytes: Uint8Array, cookie = asOperator, name = 'file.ddd') =>
  app.request(`/v1/tacho/files?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', cookie },
    body: bytes,
  });
type File = {
  id: string;
  kind: string;
  completeness: string;
  signature: string;
  firstDay: string | null;
  lastDay: string | null;
  identity: Record<string, string | null>;
  vehicle: { id: string } | null;
  driver: { id: string } | null;
};
const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;

it('keeps a card file once, reads it, and lets no viewer near it', async () => {
  expect((await upload(CARD_GEN1, asViewer)).status).toBe(403);
  expect((await call('GET', '/v1/tacho/files', asViewer)).status).toBe(403);

  const first = await upload(CARD_GEN1);
  expect(first.status).toBe(201);
  const card = (await first.json()) as File;
  expect(card).toMatchObject({
    kind: 'card',
    completeness: 'full',
    firstDay: '2020-01-01',
    lastDay: '2020-07-07',
    identity: { cardNumber: 'DRIVER0000000100', cardNation: 'FIN' },
    driver: null,
  });
  expect(card.signature).not.toBe('valid');

  const again = await upload(CARD_GEN1);
  expect(again.status).toBe(200);
  expect(((await again.json()) as File).id).toBe(card.id);

  const original = await call('GET', `/v1/tacho/files/${card.id}/original`, asOperator);
  expect(original.status).toBe(200);
  expect(Buffer.from(await original.arrayBuffer()).equals(CARD_GEN1)).toBe(true);
  expect(original.headers.get('content-disposition')).toContain('file.ddd');

  const rows = await db.select({ action: audit.action }).from(audit);
  const actions = rows.map((r) => r.action);
  expect(actions.filter((a) => a === 'tacho.upload')).toHaveLength(1);
  expect(actions).toContain('tacho.original');
});

it('keeps a file it cannot read as damaged, and refuses an empty body', async () => {
  expect((await upload(new Uint8Array())).status).toBe(400);
  const res = await upload(new Uint8Array([1, 2, 3]));
  expect(res.status).toBe(201);
  const file = (await res.json()) as File;
  expect(file).toMatchObject({ completeness: 'damaged', signature: 'unchecked' });
  const detail = await json<{ warnings: string[]; verifier: string }>(
    call('GET', `/v1/tacho/files/${file.id}`, asOperator),
  );
  expect(detail.warnings.length).toBeGreaterThan(0);
  expect(detail.verifier).toMatch(/^dddparser \d/);
});

it('keeps a VU file cut short as partial and leaves its signature unchecked', async () => {
  const sample = fixture('vu-gen1.ddd');
  const cut = sample.subarray(0, Math.floor(sample.length * 0.7));
  const file = await json<File>(upload(cut, asOperator, 'cut.ddd'));
  expect(file).toMatchObject({ kind: 'vu', completeness: 'partial', signature: 'unchecked' });
  expect(file.vehicle).toBeNull();
  const detail = await json<{ warnings: string[] }>(
    call('GET', `/v1/tacho/files/${file.id}`, asOperator),
  );
  expect(detail.warnings.join(' ')).toMatch(/rest of the file was ignored/);
});

it('matches a VU file by VIN and a card file once its card is an ident', async () => {
  const vu = await json<File>(upload(VU, asOperator, 'vu.ddd'));
  expect(vu).toMatchObject({ kind: 'vu', completeness: 'partial', vehicle: { id: 'u-truck' } });

  const { id: driverId } = await json<{ id: string }>(
    call('POST', '/v1/drivers', asOperator, { name: 'Ann' }),
  );
  const card = await json<File>(upload(CARD_GEN2));
  expect(card.driver).toBeNull();
  const queue = await json<{ files: File[] }>(
    call('GET', '/v1/tacho/files?matched=false&kind=card', asOperator),
  );
  expect(queue.files.map((f) => f.id)).toContain(card.id);

  expect(
    (await call('PATCH', `/v1/tacho/files/${card.id}`, asOperator, { vehicleId: 'u-van' })).status,
  ).toBe(400);
  const assigned = await json<File>(
    call('PATCH', `/v1/tacho/files/${card.id}`, asOperator, { driverId }),
  );
  expect(assigned.driver?.id).toBe(driverId);
  const idents = await json<{ idents: { kind: string; value: string }[] }>(
    call('GET', `/v1/drivers/${driverId}`, asOperator),
  );
  expect(idents.idents).toContainEqual(
    expect.objectContaining({
      kind: 'tacho_card',
      value: 'DRIVER0000000100',
      expiresOn: '2024-12-31',
    }),
  );

  // A file of the card uploaded before it was an ident stays in the queue for a person.
  const byDriver = await json<{ files: File[] }>(
    call('GET', `/v1/tacho/files?driverId=${driverId}`, asOperator),
  );
  expect(byDriver.files.map((f) => f.id)).toEqual([card.id]);
  const left = await json<{ files: File[] }>(
    call('GET', '/v1/tacho/files?matched=false&kind=card', asOperator),
  );
  expect(left.files.map((f) => f.identity.cardNumber)).toContain('DRIVER0000000100');
});

it('writes driver-slot sessions as tacho assignments, once, and closes an open one', async () => {
  const [ann] = await json<{ drivers: { driver: { id: string; name: string } }[] }>(
    call('GET', '/v1/drivers?q=Ann', asOperator),
  ).then((r) => r.drivers.map((d) => d.driver));
  const began = new Date('2025-09-08T06:00:00Z');
  const session = { nation: 'FIN', number: 'DRIVER0000000100', began, ended: null };
  const stranger = { nation: 'D', number: 'NOBODY000000000', began, ended: null };
  expect(await recordSessions('u-truck', [session, stranger])).toBe(1);
  const ended = new Date('2025-09-08T15:00:00Z');
  expect(await recordSessions('u-truck', [{ ...session, ended }])).toBe(1);
  expect(await recordSessions('u-truck', [{ ...session, ended }])).toBe(0);
  const rows = await db.select().from(driverAssignment);
  const tacho = rows.filter((r) => r.source === 'tacho');
  expect(tacho).toHaveLength(1);
  expect(tacho[0]).toMatchObject({
    driverId: ann?.id,
    vehicleId: 'u-truck',
    beganAt: began,
    endedAt: ended,
  });
});

type Due = {
  subject: string;
  id: string;
  trackedFrom: string;
  coveredThrough: string | null;
  dueOn: string;
  state: string;
  cardExpiresOn: string | null;
  cardExpired: boolean;
  lockGaps: unknown[];
};
const dueOf = (query = '') =>
  json<{ due: Due[]; total: number }>(call('GET', `/v1/tacho/due${query}`, asOperator));

it('counts each tracked vehicle and carded driver from its downloads', async () => {
  expect((await call('GET', '/v1/tacho/due', asViewer)).status).toBe(403);
  expect((await call('GET', '/v1/tacho/due?state=late', asOperator)).status).toBe(400);
  const { due, total } = await dueOf();
  expect(total).toBe(2);
  expect(due[0]).toMatchObject({
    subject: 'vehicle',
    id: 'u-truck',
    coveredThrough: '2025-09-12',
    dueOn: '2025-12-11',
    state: 'overdue',
    lockGaps: [],
  });
  // The card was an ident only from today, so its older file covers none of the tracked span.
  expect(due[1]).toMatchObject({
    subject: 'driver',
    coveredThrough: null,
    cardExpiresOn: '2024-12-31',
    cardExpired: true,
  });
  expect(due[1]?.dueOn).toBe(
    new Date(Date.parse(`${due[1]?.trackedFrom}T00:00:00Z`) + 28 * 86_400_000)
      .toISOString()
      .slice(0, 10),
  );
  expect((await dueOf('?subject=driver')).due.map((d) => d.subject)).toEqual(['driver']);
  expect((await dueOf('?state=overdue')).due.map((d) => d.id)).toEqual(['u-truck']);
});

it('tracks a vehicle from a date a person names, and stops', async () => {
  const put = (id: string, trackedFrom: unknown, cookie = asOperator) =>
    call('PUT', `/v1/tacho/units/${id}`, cookie, { trackedFrom });
  expect((await put('u-van', '2026-01-01', asViewer)).status).toBe(403);
  expect((await put('u-van', '2026-02-30')).status).toBe(400);
  expect((await put('nobody', '2026-01-01')).status).toBe(404);
  expect(await json(put('u-van', '2026-01-01'))).toEqual({
    vehicleId: 'u-van',
    trackedFrom: '2026-01-01',
  });
  expect((await dueOf()).due).toContainEqual(
    expect.objectContaining({
      id: 'u-van',
      coveredThrough: null,
      dueOn: '2026-04-01',
      state: 'overdue',
    }),
  );
  expect((await call('DELETE', '/v1/tacho/units/u-van', asOperator)).status).toBe(200);
  expect((await call('DELETE', '/v1/tacho/units/u-van', asOperator)).status).toBe(404);
  expect((await dueOf()).due.map((d) => d.id)).not.toContain('u-van');
  const actions = (await db.select({ action: audit.action }).from(audit)).map((r) => r.action);
  expect(actions).toEqual(expect.arrayContaining(['tacho.track', 'tacho.untrack']));
});

const unzipped = async (res: Response) => {
  const dir = mkdtempSync(join(tmpdir(), 'tacho-'));
  writeFileSync(join(dir, 'x.zip'), Buffer.from(await res.arrayBuffer()));
  execFileSync('unzip', ['-q', 'x.zip'], { cwd: dir });
  return {
    names: readdirSync(dir)
      .filter((n) => n !== 'x.zip')
      .sort(),
    read: (name: string) => readFileSync(join(dir, name)),
  };
};

it('exports the originals of a period with what no file covers', async () => {
  const exp = (query: string, cookie = asOperator) =>
    call('GET', `/v1/tacho/export${query}`, cookie);
  expect((await exp('?from=2025-09-01&to=2025-09-30', asViewer)).status).toBe(403);
  expect((await exp('?from=2025-09-30&to=2025-09-01')).status).toBe(400);
  expect((await exp('?from=2025-09-01')).status).toBe(400);

  const res = await exp('?from=2025-09-01&to=2025-09-30&vehicleId=u-truck');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-disposition')).toContain('tachograph_2025-09-01_2025-09-30.zip');
  const zip = await unzipped(res);
  expect(zip.names).toEqual([
    'MISSING.txt',
    expect.stringMatching(/^M_WDB9634031L123456_\d{8}_\d{4}\.ddd$/),
  ]);
  expect(zip.read(zip.names[1] as string).equals(VU)).toBe(true);
  expect(zip.read('MISSING.txt').toString()).toContain(
    'Vehicle Truck: no file covers 2025-09-13 to 2025-09-30',
  );

  const all = await unzipped(await exp('?from=2020-01-01&to=2020-12-31'));
  expect(all.names.filter((n) => n.startsWith('C_DRIVER0000000100_'))).toHaveLength(2);

  const rows = await db.select().from(audit);
  expect(rows.filter((r) => r.action === 'tacho.export')).toHaveLength(2);
});

it('refuses an export over 4 GB before it writes an audit row or a byte', async () => {
  const before = (await db.select().from(audit)).length;
  const size = vi.spyOn(deps().media, 'size').mockResolvedValue(0xffffffff);
  try {
    const res = await call('GET', '/v1/tacho/export?from=2020-01-01&to=2020-12-31', asOperator);
    expect(res.status).toBe(413);
  } finally {
    size.mockRestore();
  }
  expect((await db.select().from(audit)).length).toBe(before);
});

it("reads a driver's infringements from every card file of theirs, merged by day", async () => {
  const [ann] = await json<{ drivers: { driver: { id: string } }[] }>(
    call('GET', '/v1/drivers?q=Ann', asOperator),
  ).then((r) => r.drivers.map((d) => d.driver));
  const driverId = ann?.id as string;
  const queue = await json<{ files: File[] }>(
    call('GET', '/v1/tacho/files?matched=false&kind=card', asOperator),
  );
  for (const f of queue.files.filter((f) => f.identity.cardNumber === 'DRIVER0000000100'))
    await call('PATCH', `/v1/tacho/files/${f.id}`, asOperator, { driverId });

  const read = (id: string, query: string, cookie = asOperator) =>
    call('GET', `/v1/tacho/drivers/${id}/compliance${query}`, cookie);
  expect((await read(driverId, '?from=2020-03-01&to=2020-03-31', asViewer)).status).toBe(403);
  expect((await read(driverId, '?from=2020-03-31&to=2020-03-01')).status).toBe(400);
  expect((await read(driverId, '?from=2019-01-01&to=2020-12-31')).status).toBe(400);
  expect((await read('nobody', '?from=2020-03-01&to=2020-03-31')).status).toBe(404);

  type Read = {
    files: number;
    timeZone: string;
    infringements: { start: string; end: string }[];
    days: { date: string }[];
    gaps: { from: string; to: string }[];
  };
  const march = await json<Read>(read(driverId, '?from=2020-03-01&to=2020-03-31'));
  expect(march.files).toBe(2);
  expect(march.days.map((d) => d.date)[0]).toBe('2020-03-01');
  expect(march.days.every((d) => d.date <= '2020-03-31')).toBe(true);
  expect(march.infringements.length).toBeGreaterThan(0);
  expect(
    march.infringements.every((i) => i.end > '2020-03-01' && i.start < '2020-04-01T23:59'),
  ).toBe(true);

  const after = await json<Read>(read(driverId, '?from=2021-02-01&to=2021-02-28'));
  expect(after.gaps).toEqual([{ from: '2021-02-06', to: '2021-02-28' }]);

  const rows = await db.select().from(audit);
  expect(rows.filter((r) => r.action === 'tacho.compliance').length).toBeGreaterThan(0);
});

it('moves what a VU file recorded when a person gives it to another vehicle', async () => {
  const file = await json<File>(upload(VU, asOperator, 'moved.ddd'));
  expect(file.vehicle?.id).toBe('u-truck');
  const locksOf = async (vehicleId: string) =>
    (await db.select().from(tachoLock)).filter((lock) => lock.vehicleId === vehicleId).length;
  const recorded = await locksOf('u-truck');
  expect(recorded).toBeGreaterThan(0);
  const moved = await call('PATCH', `/v1/tacho/files/${file.id}`, asOperator, {
    vehicleId: 'u-van',
  });
  expect(moved.status).toBe(200);
  expect(await locksOf('u-truck')).toBe(0);
  expect(await locksOf('u-van')).toBe(recorded);
});
