// A batch that waits for its turn while its organisation is deleted.
import { asc, eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

/// Runs once, right after a batch heard that its organisation is live.
const control = vi.hoisted(() => ({ afterLive: null as null | (() => Promise<unknown>) }));
vi.mock('../settings/index.js', async (real) => {
  const actual = await real<typeof import('../settings/index.js')>();
  return {
    ...actual,
    organizationIsLive: async () => {
      const live = await actual.organizationIsLive();
      const act = control.afterLive;
      control.afterLive = null;
      await act?.();
      return live;
    },
  };
});

const { REPLAY, identLane, serially, unitLane, waitingKeys } = await import(
  '../../adapters/engine/index.js'
);
const { db } = await import('../../db/client.js');
const { acrossOrgs, withOrg } = await import('../../db/org.js');
const {
  ORG,
  alert,
  alertAction,
  alertFiring,
  batchQueue,
  calcState,
  media,
  organization,
  telemetry,
  user,
  vehicle,
} = await import('../../db/schema.js');
const { deps, install, jobs } = await import('../../ports/index.js');
const { saveAlert } = await import('../alerts/index.js');
const { defaultInstallName, restoreOrganization, softDeleteOrganization } = await import(
  '../settings/index.js'
);
const { DeletedOrganization, INTAKE, apply, dropSetAside, queueBatch } = await import('./index.js');

/// Two transactions at once need several connections: set FS_TEST_DATABASE_URL to a disposable Postgres.
const pooled = it.skipIf(deps().database.singleConnection);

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

const queued = () => db.select().from(batchQueue).orderBy(asc(batchQueue.seq));
const storedAt = async () =>
  (await db.select({ at: telemetry.at }).from(telemetry).orderBy(asc(telemetry.at))).map((row) =>
    row.at.toISOString(),
  );
/// The marker alone: the console refuses to delete an organisation that still has units.
const mark = (deletedAt: Date | null) =>
  acrossOrgs(() => db.update(organization).set({ deletedAt }));
/// Takes the lane until the answer is called.
const hold = (lane: string) => {
  let release = () => {};
  const held = serially(lane, () => new Promise<void>((done) => (release = done)));
  return async () => {
    release();
    await held;
  };
};

afterEach(async () => {
  control.afterLive = null;
  await restoreOrganization(ORG);
  await db.delete(batchQueue);
  await db.delete(telemetry);
  await db.delete(vehicle);
});

it('keeps what waits when its organisation is deleted and stores it once after a restore', async () => {
  const release = hold(identLane(IDENT));
  await queueBatch(batch(1) as never);
  await queueBatch(batch(2) as never);
  const drained = jobs().run(INTAKE);
  await expect.poll(() => waitingKeys().length).toBeGreaterThan(0);

  expect(await softDeleteOrganization(defaultInstallName)).toEqual({ ok: true });
  await release();
  await drained;
  await jobs().run(INTAKE);
  expect(await storedAt()).toEqual([]);
  expect(await queued()).toMatchObject([
    { tries: 0, error: null, failedAt: null },
    { tries: 0, error: null, failedAt: null },
  ]);

  await restoreOrganization(ORG);
  await queueBatch(batch(3) as never);
  await jobs().run(INTAKE);
  await jobs().run(INTAKE);
  expect(await storedAt()).toEqual([1, 2, 3].map((n) => `2026-12-20T08:0${n}:00.000Z`));
  expect(await queued()).toEqual([]);
});

it('keeps a batch whose organisation is deleted while it is being stored', async () => {
  control.afterLive = () => softDeleteOrganization(defaultInstallName);
  await queueBatch(batch(1) as never);
  await jobs().run(INTAKE);
  expect(await storedAt()).toEqual([]);
  expect(await queued()).toMatchObject([{ tries: 0, owed: null, error: null }]);

  await restoreOrganization(ORG);
  await jobs().run(INTAKE);
  expect(await storedAt()).toHaveLength(1);
  expect(await queued()).toEqual([]);
});

it('keeps what a stored batch still owes until the restore', async () => {
  await db.insert(vehicle).values({ id: 'v-owed', ident: 'cam-owed', name: 'Van' });
  const release = hold(unitLane('v-owed'));
  const from = '2026-12-20T08:01:00.000Z';
  await db.insert(batchQueue).values({
    batch: {},
    units: ['cam-owed'],
    owed: { refresh: [], pulls: [], verdicts: [], replays: [{ vehicleId: 'v-owed', from }] },
  });
  const drained = jobs().run(INTAKE);
  await expect.poll(() => waitingKeys().length).toBeGreaterThan(0);
  await mark(new Date());
  await release();
  await drained;
  const asked = () => db.select().from(calcState).where(eq(calcState.name, REPLAY));
  expect(await asked()).toEqual([]);
  expect(await queued()).toHaveLength(1);

  await mark(null);
  await jobs().run(INTAKE);
  expect(await asked()).toHaveLength(1);
  expect(await queued()).toEqual([]);
});

it('sends no letter about an old event a restore brings in', async () => {
  await db.insert(vehicle).values({ id: 'v-late', ident: IDENT, name: 'Van' });
  await db.insert(user).values({
    id: 'one',
    email: 'one@example.test',
    name: 'One',
    role: 'owner',
    passwordHash: 'x',
  });
  const saved = await saveAlert(
    {
      name: 'Phone',
      level: 'critical',
      trigger: { kind: 'event', types: ['phone'] },
      actions: [
        {
          kind: 'email',
          to: { userIds: ['one'], roles: [], groupPeople: false },
          subject: 'Phone',
          body: 'x',
        },
      ],
    } as never,
    { id: null, name: 'T' } as never,
  );
  expect(saved).toHaveProperty('id');
  /// Older than the event, or the alert would pass it over whatever its age.
  await db.update(alert).set({ triggerEditedAt: new Date(0) });
  const at = '2026-12-20T08:01:00.000Z';
  const event = {
    key: 'late-event',
    ident: IDENT,
    type: 'phone',
    severity: 1,
    occurredAt: at,
    receivedAt: at,
    confidence: null,
    lat: null,
    lon: null,
    speedKmh: null,
    source: 'test',
  };
  await db
    .insert(batchQueue)
    .values({ batch: { ...batch(1), events: [event] } as never, units: [IDENT] });
  await mark(new Date());
  await jobs().run(INTAKE);
  expect(await db.select().from(alertFiring)).toEqual([]);

  await mark(null);
  await jobs().run(INTAKE);
  expect(await db.select().from(alertFiring)).toMatchObject([{ status: 'late' }]);
  expect(await db.select().from(alertAction)).toEqual([]);
});

it('clears what a deleted organisation keeps once retention passes it, clip files too', async () => {
  const removed: string[] = [];
  const ports = deps();
  install({
    ...ports,
    media: { ...ports.media, remove: async (key: string) => void removed.push(key) },
  });
  const old = new Date('2026-01-01T00:00:00.000Z');
  /// A resent clip lands on the same key, so the kept batch still needs the file.
  const clip = (name: string) => ({
    ...batch(1),
    media: [
      { storageKey: `${name}.mp4` },
      { storageKey: 'resent.mp4' },
      { storageKey: 'stored.mp4' },
    ],
  });
  const cut = new Date('2026-06-01T00:00:00.000Z');
  /// Another organisation's clip: the sweep runs in its own and still has to see it.
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'other', name: 'Other' }).onConflictDoNothing(),
  );
  await withOrg('other', () =>
    db.insert(media).values({
      id: 'stored',
      key: 'stored',
      ident: 'cam-other',
      kind: 'clip',
      startedAt: old,
      storageKey: 'stored.mp4',
    }),
  );
  try {
    await db.insert(batchQueue).values([
      { batch: clip('old'), units: [IDENT], receivedAt: old },
      {
        batch: { ...clip('new'), media: [{ storageKey: 'resent.mp4' }] },
        units: [IDENT],
        receivedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    ]);
    /// A live organisation's old batch still goes in, so the same sweep leaves it alone.
    expect(await dropSetAside(cut)).toBe(0);
    await mark(new Date());
    expect(await dropSetAside(cut)).toBe(1);
    expect(await queued()).toMatchObject([{ batch: { media: [{ storageKey: 'resent.mp4' }] } }]);
    await vi.waitFor(() => expect(removed).toEqual(['old.mp4']));
  } finally {
    install(ports);
    await withOrg('other', () => db.delete(media));
  }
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

it('takes back the rows of a batch whose queue row retention has cleared', async () => {
  const [row] = await db
    .insert(batchQueue)
    .values({ batch: batch(3) as never, units: [IDENT] })
    .returning({ seq: batchQueue.seq });
  await db.delete(batchQueue);
  await expect(apply(batch(3) as never, row?.seq)).rejects.toThrow(DeletedOrganization);
  expect(await storedAt()).toEqual([]);
});

pooled('keeps an old batch when a restore commits while retention runs', async () => {
  await db
    .insert(batchQueue)
    .values({ batch: batch(1), units: [IDENT], receivedAt: new Date('2026-01-01T00:00:00.000Z') });
  await mark(new Date());
  let commit = () => {};
  let restored = () => {};
  const written = new Promise<void>((done) => (restored = done));
  const restore = db.transaction(async () => {
    await restoreOrganization(ORG);
    restored();
    await new Promise<void>((done) => (commit = done));
  });
  await written;
  const swept = dropSetAside(new Date('2026-06-01T00:00:00.000Z'));
  /// The sweep has either finished, which is the loss, or waits for the restore.
  await Promise.race([swept, new Promise((done) => setTimeout(done, 500))]);
  commit();
  await restore;
  expect(await swept).toBe(0);
  expect(await queued()).toHaveLength(1);
});
