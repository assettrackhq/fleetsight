// A batch that waits for its turn while its organisation is deleted.
import { afterEach, expect, it } from 'vitest';

const { identLane, serially, waitingKeys } = await import('../../adapters/engine/index.js');
const { db } = await import('../../db/client.js');
const { ORG, batchQueue, telemetry } = await import('../../db/schema.js');
const { jobs } = await import('../../ports/index.js');
const { defaultInstallName, restoreOrganization, softDeleteOrganization } = await import(
  '../settings/index.js'
);
const { DeletedOrganization, INTAKE, apply, queueBatch } = await import('./index.js');

const IDENT = 'cam-unclaimed';
const batch = (minute: number) => ({
  gateway: 't',
  sentAt: new Date().toISOString(),
  positions: [
    {
      ident: IDENT,
      timestamp: `2026-12-20T08:0${minute}:00.000Z`,
      receivedAt: `2026-12-20T08:0${minute}:00.000Z`,
      'position.latitude': 57.7,
      'position.longitude': 11.9,
      'position.speed': 30,
      'position.direction': 90,
      'position.altitude': 20,
      params: { 'position.valid': true },
    },
  ],
});

afterEach(async () => {
  await restoreOrganization(ORG);
});

it('stores no position of a batch whose organisation is deleted while it waits', async () => {
  let release = () => {};
  const held = serially(identLane(IDENT), () => new Promise<void>((done) => (release = done)));
  await queueBatch(batch(1) as never);
  const drained = jobs().run(INTAKE);
  await expect.poll(() => waitingKeys().length).toBeGreaterThan(0);

  expect(await softDeleteOrganization(defaultInstallName)).toEqual({ ok: true });
  release();
  await held;
  await drained;
  expect(await db.select().from(telemetry)).toEqual([]);
  expect(await db.select().from(batchQueue)).toEqual([]);

  await restoreOrganization(ORG);
  await queueBatch(batch(2) as never);
  await jobs().run(INTAKE);
  expect(await db.select().from(telemetry)).toHaveLength(1);
});

it('takes back the rows of a batch whose organisation is deleted before it commits', async () => {
  const before = await db.$count(telemetry);
  const [row] = await db
    .insert(batchQueue)
    .values({ batch: batch(3) as never, units: [IDENT] })
    .returning({ seq: batchQueue.seq });
  expect(await softDeleteOrganization(defaultInstallName)).toEqual({ ok: true });
  await expect(apply(batch(3) as never, row?.seq)).rejects.toThrow(DeletedOrganization);
  expect(await db.$count(telemetry)).toBe(before);
});
