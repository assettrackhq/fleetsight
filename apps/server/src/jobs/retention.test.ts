// The two tables nothing else bounds: the audit log and the ledger of idempotency receipts.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

it('drops old positions across several bites and keeps the last sensor change before the cut', async () => {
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

  expect(await dropPositionsBefore(cut)).toBe(count);
  expect((await db.select().from(telemetry)).map((r) => r.at.getTime())).toEqual([t(5).getTime()]);
  const left = (await db.select().from(sensorChange))
    .map((r) => [r.key, r.value])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || Number(a[1]) - Number(b[1]));
  expect(left).toEqual([
    ['door', true],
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
