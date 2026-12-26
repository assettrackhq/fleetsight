// The two tables nothing else bounds: the audit log and the ledger of idempotency receipts.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'routly-'));
const ports = await import('../ports/index.js');
const { diskMedia } = await import('../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(root) });

const { db } = await import('../db/client.js');
const { dropPositionsBefore } = await import('../domain/ingest/index.js');
const { apiRequest, audit, sensorChange, telemetry, toolCall } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { DAY_MS, HOUR_MS } = await import('../config/time.js');
const { sweep } = await import('./retention.js');

const auditRow = async (id: string, at: Date) =>
  await db.insert(audit).values({ id, at, action: 'media.download', actorName: 'An Owner' });
const receipt = async (id: string, at: Date) =>
  await db.insert(toolCall).values({ id, at, tool: 'hold_clips', shape: '{}', answer: {} });

it('drops audit rows and receipts past their age and keeps the rest', async () => {
  const now = new Date();
  const old = (ms: number) => new Date(now.getTime() - ms);

  await auditRow('a-old', old((limits.retention.auditDays + 1) * DAY_MS));
  await auditRow('a-kept', old((limits.retention.auditDays - 1) * DAY_MS));
  await receipt('r-old', old((limits.retention.receiptHours + 1) * HOUR_MS));
  await receipt('r-kept', old((limits.retention.receiptHours - 1) * HOUR_MS));

  const done = await sweep(now);
  expect(done.auditRows).toBe(1);
  expect(done.receipts).toBe(1);
  expect((await db.select().from(audit)).map((r) => r.id)).toEqual(['a-kept']);
  expect((await db.select().from(toolCall)).map((r) => r.id)).toEqual(['r-kept']);
});

it('drops old positions and unreported restorations but retains each genuine report', async () => {
  const cut = new Date('2026-03-01T00:00:00Z');
  const t = (minutes: number) => new Date(cut.getTime() + minutes * 60_000);
  const count = limits.retention.batch * 2 + 7;
  await db
    .insert(telemetry)
    .values(Array.from({ length: count }, (_, i) => ({ ident: 'ret-1', at: t(-1 - i) })));
  await db.insert(telemetry).values([{ ident: 'ret-1', at: t(5) }]);
  await db.insert(sensorChange).values([
    { ident: 'ret-1', key: 'fuel', at: t(-300), value: 1 },
    { ident: 'ret-1', key: 'fuel', at: t(-200), value: 2 },
    { ident: 'ret-1', key: 'fuel', at: t(-100), value: 3 },
    { ident: 'ret-1', key: 'fuel', at: t(10), value: 4 },
    { ident: 'ret-1', key: 'door', at: t(-50), value: true },
  ]);

  expect(await dropPositionsBefore(cut)).toBe(count - 1);
  expect((await db.select().from(telemetry)).map((r) => r.at.getTime())).toEqual([
    t(-1).getTime(),
    t(5).getTime(),
  ]);
  const left = (await db.select().from(sensorChange))
    .map((r) => [r.key, r.value])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || Number(a[1]) - Number(b[1]));
  expect(left).toEqual([
    ['door', true],
    ['fuel', 1],
    ['fuel', 2],
    ['fuel', 3],
    ['fuel', 4],
  ]);
});

it("drops a camera's log past the install's retention, in bites, and keeps the rest", async () => {
  const { deviceLog, vehicle } = await import('../db/schema.js');
  const { readSettings } = await import('../domain/settings/index.js');
  await db.insert(vehicle).values({ id: 'ret-v', ident: 'ret-cam', name: 'Ret' });
  const now = new Date();
  const cut = now.getTime() - (await readSettings()).retentionDays * DAY_MS;
  const count = limits.retention.batch + 3;
  await db.insert(deviceLog).values([
    ...Array.from({ length: count }, (_, i) => ({
      id: `dl-old-${i}`,
      vehicleId: 'ret-v',
      at: new Date(cut - (i + 1) * 1000),
      event: 'session.opened' as const,
    })),
    { id: 'dl-kept', vehicleId: 'ret-v', at: new Date(cut + 60_000), event: 'session.closed' },
  ]);
  expect((await sweep(now)).deviceLog).toBe(count);
  expect((await db.select().from(deviceLog)).map((r) => r.id)).toEqual(['dl-kept']);
});

it("drops the request log past the install's retention and keeps the rest", async () => {
  const now = new Date();
  const { readSettings } = await import('../domain/settings/index.js');
  const cut = now.getTime() - (await readSettings()).retentionDays * DAY_MS;
  const row = (id: string, at: number) => ({
    id,
    at: new Date(at),
    keyId: 'k',
    name: 'list_units',
    result: 'ok' as const,
    ms: 1,
  });
  await db.insert(apiRequest).values([row('q-old', cut - 60_000), row('q-kept', cut + 60_000)]);

  expect((await sweep(now)).requests).toBe(1);
  expect((await db.select().from(apiRequest)).map((r) => r.id)).toEqual(['q-kept']);
});

it('takes the tracks past a shorter retention and leaves the trips, through a recompute too', async () => {
  const { setting, vehicle } = await import('../db/schema.js');
  const { requestReplay, runReplays } = await import('../adapters/engine/index.js');
  const { parseSpec, runSpec } = await import('../domain/dashboards/report.js');
  const { ingestBatch } = await import('../domain/ingest/ingest.js');
  const { trackBetween, tripsBetween } = await import('../domain/ingest/trips.js');
  const now = new Date('2026-05-20T12:00:00Z');
  const began = now.getTime() - 10 * DAY_MS;
  const MIN = 60_000;
  await db
    .insert(vehicle)
    .values({ id: 'ret-t', ident: 'ret-trip', name: 'Trip', protocol: 'jt808' });
  const positions = Array.from({ length: 40 }, (_, minute) => {
    const moves = minute <= 10;
    const stamp = new Date(began + minute * MIN).toISOString();
    return {
      ident: 'ret-trip',
      timestamp: stamp,
      receivedAt: stamp,
      'position.latitude': 59.33 + Math.min(minute, 10) / 1000,
      'position.longitude': 18.06,
      'position.speed': moves ? 50 : 0,
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true, 'jt808.status': moves ? 1 : 0 },
    };
  });
  await ingestBatch({ gateway: 't', sentAt: now.toISOString(), positions });
  await runReplays(now);

  const day = new Date(began).toISOString().slice(0, 10);
  const asked = parseSpec({
    source: 'trips',
    window: { from: day, to: day },
    filter: [
      { field: 'unitId', op: 'in', value: ['ret-t'] },
      { field: 'kind', op: '=', value: 'trip' },
    ],
    groupBy: ['unit'],
    metrics: [{ field: 'distanceKm', agg: 'sum', as: 'km' }],
  });
  if ('error' in asked) throw new Error(asked.error);
  const read = async () => ({
    fixes: (await trackBetween('ret-t', began, began + 10 * MIN))?.length,
    trips: (await tripsBetween('ret-t', began - MIN, began + DAY_MS, { withDrivers: false }))
      ?.length,
    distances: (await runSpec(asked.spec, 'UTC')).rows.map((row) => row.km),
  });
  const before = await read();
  expect(before).toMatchObject({ trips: 1, distances: [1.1] });
  expect(before.fixes).toBeGreaterThan(0);

  await db.insert(setting).values({ key: 'retentionDays', value: 7 });
  expect((await sweep(now)).positions).toBe(positions.length - 1);
  expect(await read()).toEqual({ ...before, fixes: 0 });

  await requestReplay('ret-t', new Date(began));
  await runReplays(now);
  expect(await read()).toEqual({ ...before, fixes: 0 });
  await db.delete(setting);
});

it('removes every retained kind across bites instead of in one unbounded delete', async () => {
  const {
    alertFiring: firings,
    apiRequest: requests,
    audit: audits,
    batchQueue,
    session: sessions,
    toolCall: calls,
    user: people,
  } = await import('../db/schema.js');
  const retention = limits.retention as { batch: number };
  const savedBatch = retention.batch;
  retention.batch = 2;
  const now = new Date();
  const old = new Date(0);
  const kept = new Date(now.getTime() - 1000);
  const later = new Date(now.getTime() + DAY_MS);
  try {
    await db.insert(people).values({
      id: 'ret-bite-person',
      email: 'ret-bite@fleet.test',
      role: 'viewer',
      passwordHash: '',
    });
    await db.insert(audits).values([
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `a-bite-${i}`,
        at: old,
        action: 'media.download',
        actorName: 'An Owner',
      })),
      { id: 'a-bite-kept', at: kept, action: 'media.download', actorName: 'An Owner' },
    ]);
    await db.insert(calls).values([
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `r-bite-${i}`,
        at: old,
        tool: 'hold_clips',
        shape: '{}',
        answer: {},
      })),
      { id: 'r-bite-kept', at: kept, tool: 'hold_clips', shape: '{}', answer: {} },
    ]);
    await db.insert(requests).values([
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `q-bite-${i}`,
        at: old,
        keyId: 'k',
        name: 'list_units',
        result: 'ok' as const,
        ms: 1,
      })),
      { id: 'q-bite-kept', at: kept, keyId: 'k', name: 'list_units', result: 'ok' as const, ms: 1 },
    ]);
    await db
      .insert(batchQueue)
      .values([
        ...Array.from({ length: 5 }, () => ({ batch: {}, failedAt: old })),
        { batch: {}, failedAt: kept },
      ]);
    await db.insert(sessions).values([
      ...Array.from({ length: 5 }, (_, i) => ({
        tokenHash: `bite-session-${i}`,
        userId: 'ret-bite-person',
        expiresAt: old,
      })),
      { tokenHash: 'bite-session-kept', userId: 'ret-bite-person', expiresAt: later },
    ]);
    await db.insert(firings).values([
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `f-bite-${i}`,
        alertId: null,
        alertName: 'Bites',
        level: 'high' as const,
        vehicleId: null,
        unitName: 'Van 7',
        key: `ret-bite:${i}`,
        at: old,
        edge: 'start' as const,
        trigger: {},
        status: 'fired' as const,
      })),
      {
        id: 'f-bite-kept',
        alertId: null,
        alertName: 'Bites',
        level: 'high' as const,
        vehicleId: null,
        unitName: 'Van 7',
        key: 'ret-bite:kept',
        at: kept,
        edge: 'start' as const,
        trigger: {},
        status: 'fired' as const,
      },
    ]);

    const done = await sweep(now);
    expect(done.auditRows).toBeGreaterThanOrEqual(5);
    expect(done.receipts).toBeGreaterThanOrEqual(5);
    expect(done.requests).toBeGreaterThanOrEqual(5);
    expect(done.batches).toBeGreaterThanOrEqual(5);
    expect(done.sessions).toBeGreaterThanOrEqual(5);
    expect(done.firings).toBeGreaterThanOrEqual(5);
    const keptIds = async <T extends { id: string }>(rows: T[], prefix: string) =>
      rows.map((row) => row.id).filter((id) => id.startsWith(prefix));
    expect(await keptIds(await db.select().from(audits), 'a-bite-')).toEqual(['a-bite-kept']);
    expect(await keptIds(await db.select().from(calls), 'r-bite-')).toEqual(['r-bite-kept']);
    expect(await keptIds(await db.select().from(requests), 'q-bite-')).toEqual(['q-bite-kept']);
    const keptBatch = (await db.select().from(batchQueue)).filter(
      (r) => r.failedAt?.getTime() === kept.getTime(),
    );
    expect(keptBatch).toHaveLength(1);
    expect((await db.select().from(batchQueue)).filter((r) => r.failedAt?.getTime() === 0)).toEqual(
      [],
    );
    expect(
      (await db.select().from(sessions))
        .map((r) => r.tokenHash)
        .filter((hash) => hash.startsWith('bite-session-')),
    ).toEqual(['bite-session-kept']);
    expect(
      (await db.select().from(firings)).map((r) => r.id).filter((id) => id.startsWith('f-bite-')),
    ).toEqual(['f-bite-kept']);
  } finally {
    retention.batch = savedBatch;
  }
});

it('drops nothing by the retention when the retention reads as nothing', async () => {
  const { deviceLog, setting } = await import('../db/schema.js');
  await db
    .insert(deviceLog)
    .values({ id: 'dl-ancient', vehicleId: 'ret-v', at: new Date(0), event: 'session.opened' });
  await db.insert(setting).values({ key: 'retentionDays', value: 0 });
  const swept = await sweep(new Date());
  expect([swept.positions, swept.batches, swept.deviceLog]).toEqual([0, 0, 0]);
  expect((await db.select().from(deviceLog)).map((r) => r.id).sort()).toEqual([
    'dl-ancient',
    'dl-kept',
  ]);
});

it('drops deleted unit views only past their purge date and counts them', async () => {
  const { setting } = await import('../db/schema.js');
  const now = new Date('2026-06-15T12:00:00Z');
  const view = { id: 'v', version: 1, name: 'V', cards: [] };
  await db
    .insert(setting)
    .values({
      key: 'unitViews',
      value: {
        views: [view],
        deleted: [
          {
            ...view,
            id: 'old',
            deletedAt: new Date(now.getTime() - 40 * DAY_MS).toISOString(),
            purgeAfter: new Date(now.getTime() - 1000).toISOString(),
          },
          {
            ...view,
            id: 'kept',
            deletedAt: new Date(now.getTime() - DAY_MS).toISOString(),
            purgeAfter: new Date(now.getTime() + DAY_MS).toISOString(),
          },
        ],
      },
    })
    .onConflictDoUpdate({
      target: [setting.orgId, setting.key],
      set: {
        value: {
          views: [view],
          deleted: [
            {
              ...view,
              id: 'old',
              deletedAt: new Date(now.getTime() - 40 * DAY_MS).toISOString(),
              purgeAfter: new Date(now.getTime() - 1000).toISOString(),
            },
            {
              ...view,
              id: 'kept',
              deletedAt: new Date(now.getTime() - DAY_MS).toISOString(),
              purgeAfter: new Date(now.getTime() + DAY_MS).toISOString(),
            },
          ],
        },
      },
    });
  expect((await sweep(now)).unitViews).toBe(1);
  const [row] = await db.select().from(setting).where(eq(setting.key, 'unitViews'));
  const stored = row?.value as { views: { id: string }[]; deleted: { id: string }[] };
  expect(stored.deleted.map((v) => v.id)).toEqual(['kept']);
  expect(stored.views.map((v) => v.id)).toEqual(['v']);
  await db.delete(setting).where(eq(setting.key, 'unitViews'));
});

it('drops terminal schedule-run history past its own retention in bounded bites', async () => {
  const { reportSchedule, reportScheduleRun, savedReport } = await import('../db/schema.js');
  const retention = limits.retention as { batch: number };
  const savedBatch = retention.batch;
  retention.batch = 2;
  const now = new Date('2026-06-01T00:00:00Z');
  const old = new Date('2024-01-01T00:00:00Z');
  const kept = new Date(now.getTime() - DAY_MS);
  const base = {
    scheduleId: 'ret-schedule',
    reportId: 'ret-schedule-report',
    cadence: 'daily' as const,
    zone: 'UTC',
    wall: '2024-01-01T09:00',
    dst: 'normal' as const,
    periodFrom: '2024-01-01T00:00:00.000Z',
    periodTo: '2024-01-02T00:00:00.000Z',
    subject: 'Ret schedule',
    body: '# Ret schedule',
  };
  try {
    await db.insert(savedReport).values({
      id: 'ret-schedule-report',
      name: 'Ret schedule',
      query: { source: 'units', columns: ['unit'] } as never,
    });
    await db.insert(reportSchedule).values({
      id: 'ret-schedule',
      reportId: 'ret-schedule-report',
      cadence: 'daily',
      atTime: '09:00',
      zone: 'UTC',
      principalId: 'ret-principal',
      createdBy: 'ret-principal',
      updatedBy: 'ret-principal',
    });
    await db.insert(reportScheduleRun).values([
      ...Array.from({ length: 5 }, (_, i) => ({
        ...base,
        id: `rs-old-${i}`,
        boundaryKey: `old-${i}`,
        status: 'failed' as const,
        createdAt: old,
        updatedAt: old,
      })),
      {
        ...base,
        id: 'rs-pending-old',
        boundaryKey: 'pending-old',
        status: 'pending' as const,
        createdAt: old,
        updatedAt: old,
      },
      {
        ...base,
        id: 'rs-claim-old',
        boundaryKey: 'claim-old',
        status: 'failed' as const,
        processingAt: old,
        processingToken: 'claim-token',
        createdAt: old,
        updatedAt: old,
      },
      {
        ...base,
        id: 'rs-kept',
        boundaryKey: 'kept',
        status: 'sent' as const,
        createdAt: kept,
        updatedAt: kept,
      },
    ]);

    const done = await sweep(now);
    expect(done.scheduleRuns).toBe(5);
    const left = (await db.select().from(reportScheduleRun))
      .map((row) => row.id)
      .filter((id) => id.startsWith('rs-'))
      .sort();
    expect(left).toEqual(['rs-claim-old', 'rs-kept', 'rs-pending-old']);
  } finally {
    retention.batch = savedBatch;
  }
});
