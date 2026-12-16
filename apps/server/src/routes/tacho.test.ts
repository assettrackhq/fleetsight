// The tachograph archive through buildApp(), so the drift check holds every answer to the contract.
// The files are the anonymised samples in domain/tacho/fixtures (MIT, Way Data Technologies Oy).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const { audit, driverAssignment, user, vehicle } = await import('../db/schema.js');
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
  passwordHash: HASH,
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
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
    expect.objectContaining({ kind: 'tacho_card', value: 'DRIVER0000000100' }),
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
