// The gateway is shared by every organisation of an install, so its batches are cut by owner.

import type { IngestBatch, IngestPosition } from '@routly/contract';
import { and, eq, gte, inArray } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const ports = await import('../../ports/index.js');
ports.install({ ...ports.deps(), org: undefined });

const { db } = await import('../../db/client.js');
const { acrossOrgs, withOrg } = await import('../../db/org.js');
const { batchQueue, organization, sdRequest, telemetry, vehicle } = await import(
  '../../db/schema.js'
);
const { drainQueue, queueBatch, INTAKE } = await import('./index.js');
const { removeUnit } = await import('../fleet/index.js');
const { splitByOrg } = await import('./owners.js');

const control = vi.hoisted(() => ({
  held: null as null | Promise<void>,
  started: [] as string[],
  fixes: [] as (string | undefined)[],
  both: null as null | (() => void),
}));
vi.mock('./ingest.js', async (real) => {
  const actual = await real<typeof import('./ingest.js')>();
  return {
    ...actual,
    ingestBatch: async (batch: IngestBatch, seq?: number) => {
      const ident = batch.positions?.[0]?.ident ?? '';
      control.started.push(ident);
      control.fixes.push(batch.positions?.[0]?.timestamp);
      if (control.started.length >= 2) control.both?.();
      await control.held;
      return actual.ingestBatch(batch, seq);
    },
  };
});

await acrossOrgs(() =>
  db.insert(organization).values([
    { id: 'acme', name: 'Acme' },
    { id: 'beta', name: 'Beta' },
  ]),
);
await withOrg('acme', () => db.insert(vehicle).values({ id: 'v-a', ident: 'cam-a', name: 'A' }));
await withOrg('beta', () => db.insert(vehicle).values({ id: 'v-b', ident: 'cam-b', name: 'B' }));
await withOrg('beta', () =>
  db.insert(sdRequest).values({
    id: 'pull-b',
    vehicleId: 'v-b',
    channels: [1],
    from: new Date('2026-12-04T22:26:00Z'),
    to: new Date('2026-12-04T22:27:00Z'),
    status: 'running',
    mediaIds: [],
  }),
);

const fix = (ident: string): IngestPosition => ({
  ident,
  timestamp: '2026-12-04T08:00:00.000Z',
  receivedAt: '2026-12-04T08:00:00.000Z',
  'position.latitude': 57.7,
  'position.longitude': 11.9,
  'position.speed': 30,
  'position.direction': 90,
  'position.altitude': 20,
  params: { 'position.valid': true, 'engine.ignition.status': true },
});
const batch: IngestBatch = {
  gateway: 'gw',
  sentAt: '2026-12-04T08:00:01.000Z',
  positions: [fix('cam-a'), fix('cam-b'), fix('cam-nobody')],
  health: [{ ident: 'cam-b', at: '2026-12-04T08:00:00.000Z', online: true }],
  uploads: [{ requestId: 'pull-b', at: '2026-12-04T08:00:00.000Z', result: 1 }],
};

it('gives each organisation the rows of its own units and the verdicts on its own pulls', async () => {
  const parts = await splitByOrg(batch);
  expect([...parts.keys()].sort()).toEqual(['acme', 'beta']);
  expect(parts.get('acme')).toEqual({
    gateway: 'gw',
    sentAt: batch.sentAt,
    positions: [fix('cam-a')],
  });
  expect(parts.get('beta')).toEqual({
    gateway: 'gw',
    sentAt: batch.sentAt,
    positions: [fix('cam-b')],
    health: batch.health,
    uploads: batch.uploads,
  });
});

it('sends a unit with no vehicle to the install’s own organisation when it has one', async () => {
  ports.install({ ...ports.deps(), org: 'acme' });
  try {
    const parts = await splitByOrg(batch);
    expect(parts.get('acme')?.positions).toEqual([fix('cam-a'), fix('cam-nobody')]);
  } finally {
    ports.install({ ...ports.deps(), org: undefined });
  }
});

it('queues one row per organisation and stores each unit’s fixes as its owner’s', async () => {
  await queueBatch(batch);
  // Wait with the scheduler: a separate manual drain races the automatic intake run.
  await ports.jobs().run(INTAKE);
  expect(await acrossOrgs(() => db.select().from(batchQueue))).toEqual([]);
  const stored = await acrossOrgs(() =>
    db
      .select({ ident: telemetry.ident, org: telemetry.orgId })
      .from(telemetry)
      .orderBy(telemetry.ident),
  );
  expect(stored).toEqual([
    { ident: 'cam-a', org: 'acme' },
    { ident: 'cam-b', org: 'beta' },
  ]);
  const [pull] = await withOrg('beta', () =>
    db.select().from(sdRequest).where(eq(sdRequest.id, 'pull-b')),
  );
  expect(pull?.status).toBe('failed');
});

it('skips deleted organizations in a shared gateway batch without a caller organization', async () => {
  const queued = () => acrossOrgs(() => db.select({ orgId: batchQueue.orgId }).from(batchQueue));
  await acrossOrgs(() =>
    db.update(organization).set({ deletedAt: new Date() }).where(eq(organization.id, 'beta')),
  );
  try {
    await expect(queueBatch({ ...batch, positions: [fix('cam-b')] })).rejects.toThrow(
      'organization is deleted',
    );
    await queueBatch(batch);
    expect(await queued()).toEqual([{ orgId: 'acme' }]);
    await ports.jobs().run(INTAKE);
    expect(await queued()).toEqual([]);
  } finally {
    await acrossOrgs(() =>
      db.update(organization).set({ deletedAt: null }).where(eq(organization.id, 'beta')),
    );
  }
});

it('never falls back to a live organization for a removed unit of a deleted organization', async () => {
  await withOrg('beta', async () => {
    await db.insert(vehicle).values({ id: 'v-b-removed', ident: 'cam-b-removed', name: 'Old B' });
    await db.insert(telemetry).values({
      ident: 'cam-b-removed',
      at: new Date('2026-12-04T07:00:00.000Z'),
    });
    expect(await removeUnit('v-b-removed')).toBeDefined();
  });
  await acrossOrgs(() =>
    db.update(organization).set({ deletedAt: new Date() }).where(eq(organization.id, 'beta')),
  );
  ports.install({ ...ports.deps(), org: 'acme' });
  try {
    const input = {
      gateway: batch.gateway,
      sentAt: batch.sentAt,
      positions: [fix('cam-a'), fix('cam-b-removed')],
    };
    const parts = await splitByOrg(input);
    expect(parts.get('acme')?.positions).toEqual([fix('cam-a')]);
    expect(parts.has('beta')).toBe(false);
    await queueBatch(input);
    await ports.jobs().run(INTAKE);
    expect(
      await acrossOrgs(() =>
        db
          .select({ ident: telemetry.ident })
          .from(telemetry)
          .where(eq(telemetry.ident, 'cam-b-removed')),
      ),
    ).toEqual([{ ident: 'cam-b-removed' }]);
  } finally {
    await acrossOrgs(() =>
      db.update(organization).set({ deletedAt: null }).where(eq(organization.id, 'beta')),
    );
    ports.install({ ...ports.deps(), org: undefined });
  }
});

it('holds batches queued before deletion until the organization is restored', async () => {
  await acrossOrgs(() =>
    db.insert(batchQueue).values({
      orgId: 'beta',
      batch: { ...batch, positions: [fix('cam-b')] },
      units: ['cam-b'],
      owed: { replays: [], refresh: [], pulls: [], verdicts: [] },
    }),
  );
  await acrossOrgs(() =>
    db.update(organization).set({ deletedAt: new Date() }).where(eq(organization.id, 'beta')),
  );
  control.started = [];
  try {
    expect(await drainQueue()).toBe(0);
    expect(control.started).toEqual([]);
    expect(await withOrg('beta', () => db.select().from(batchQueue))).toHaveLength(1);
  } finally {
    await acrossOrgs(() =>
      db.update(organization).set({ deletedAt: null }).where(eq(organization.id, 'beta')),
    );
    await ports.jobs().run(INTAKE);
  }
});

it('keeps the rows of an organisation deleted during a shared batch and stores the rest', async () => {
  const mark = (deletedAt: Date | null) =>
    acrossOrgs(() => db.update(organization).set({ deletedAt }).where(eq(organization.id, 'beta')));
  const at = (ident: string, minute: number) => ({
    ...fix(ident),
    timestamp: `2026-12-05T08:0${minute}:00.000Z`,
  });
  const shared = (minute: number): IngestBatch => ({
    gateway: batch.gateway,
    sentAt: batch.sentAt,
    positions: [at('cam-a', minute), at('cam-b', minute)],
  });
  const stored = async (ident: string) =>
    (
      await acrossOrgs(() =>
        db
          .select({ at: telemetry.at })
          .from(telemetry)
          .where(and(eq(telemetry.ident, ident), gte(telemetry.at, new Date('2026-12-05')))),
      )
    ).length;
  let release!: () => void;
  control.held = new Promise<void>((done) => {
    release = done;
  });
  control.started = [];
  try {
    await queueBatch(shared(1));
    await queueBatch(shared(2));
    const running = ports.jobs().run(INTAKE);
    await vi.waitFor(() => expect([...control.started].sort()).toEqual(['cam-a', 'cam-b']));
    await mark(new Date());
    release();
    await running;
    await ports.jobs().run(INTAKE);
    expect([await stored('cam-a'), await stored('cam-b')]).toEqual([2, 0]);
    const kept = await acrossOrgs(() => db.select().from(batchQueue));
    expect(kept.map((row) => [row.orgId, row.tries])).toEqual([
      ['beta', 0],
      ['beta', 0],
    ]);

    await mark(null);
    control.fixes = [];
    await ports.jobs().run(INTAKE);
    expect(control.fixes).toEqual(['2026-12-05T08:01:00.000Z', '2026-12-05T08:02:00.000Z']);
    expect([await stored('cam-a'), await stored('cam-b')]).toEqual([2, 2]);
    expect(await acrossOrgs(() => db.select().from(batchQueue))).toEqual([]);
  } finally {
    release();
    control.held = null;
    await mark(null);
    await acrossOrgs(() => db.delete(telemetry).where(gte(telemetry.at, new Date('2026-12-05'))));
  }
});

it('runs disjoint organisations beside each other in their own scopes', async () => {
  await acrossOrgs(() =>
    db.insert(batchQueue).values([
      {
        orgId: 'acme',
        batch: { ...batch, positions: [fix('cam-a')] },
        units: ['cam-a'],
      },
      {
        orgId: 'beta',
        batch: { ...batch, positions: [fix('cam-b')] },
        units: ['cam-b'],
      },
    ]),
  );
  let release!: () => void;
  const held = new Promise<void>((done) => {
    release = done;
  });
  control.held = held;
  control.started = [];
  control.both = release;
  const running = drainQueue();
  try {
    await vi.waitFor(() => expect([...control.started].sort()).toEqual(['cam-a', 'cam-b']));
    expect(control.started.length).toBe(2);
  } finally {
    release();
    expect(await running).toBe(2);
    control.held = null;
    control.both = null;
  }
  expect(
    await acrossOrgs(() =>
      db
        .select({ ident: telemetry.ident, org: telemetry.orgId })
        .from(telemetry)
        .where(inArray(telemetry.ident, ['cam-a', 'cam-b']))
        .orderBy(telemetry.ident),
    ),
  ).toEqual([
    { ident: 'cam-a', org: 'acme' },
    { ident: 'cam-b', org: 'beta' },
  ]);
});

it('queues nothing for a batch none of whose rows has an owner', async () => {
  const queued = () => acrossOrgs(() => db.select().from(batchQueue));
  const before = await queued();
  expect(
    await queueBatch({
      gateway: 'gw',
      sentAt: batch.sentAt,
      positions: [fix('cam-nobody')],
      uploads: [
        { requestId: 'pull-nobody', at: '2026-12-04T08:00:00.000Z', result: 1 },
        { result: 1 } as never,
      ],
    }),
  ).toEqual({ seq: 0 });
  expect(await queued()).toEqual(before);
});

it("drops a stranger's rows when the install drops unclaimed devices, and keeps it findable", async () => {
  const kept = ports.deps();
  const removed: string[] = [];
  ports.install({
    ...kept,
    org: 'acme',
    dropUnclaimed: true,
    media: { ...kept.media, remove: async (key: string) => void removed.push(key) },
  });
  try {
    const clip = {
      ident: 'cam-nobody',
      key: 'clip-1',
      storageKey: 'nobody/clip-1.mp4',
    } as unknown as NonNullable<IngestBatch['media']>[number];
    const parts = await splitByOrg({ ...batch, media: [clip] });
    expect([...parts.keys()].sort()).toEqual(['acme', 'beta']);
    expect(parts.get('acme')?.positions?.map((p) => p.ident)).toEqual(['cam-a']);
    expect(parts.get('acme')?.media).toBeUndefined();
    await vi.waitFor(() => expect(removed).toEqual(['nobody/clip-1.mp4']));

    const { knockingIdents } = await import('../fleet/index.js');
    const knocks = await withOrg('acme', () => knockingIdents());
    expect(knocks.map((k) => k.ident)).toContain('cam-nobody');
    /// A client's own organisation is not shown strangers.
    expect((await withOrg('beta', () => knockingIdents())).map((k) => k.ident)).not.toContain(
      'cam-nobody',
    );
  } finally {
    ports.install(kept);
  }
});
