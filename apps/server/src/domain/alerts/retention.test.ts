import type { IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertFiring, telemetry, vehicle } = await import('../../db/schema.js');
const { asc, eq } = await import('drizzle-orm');
const { ingestBatch } = await import('../ingest/ingest.js');
const { pendingReplays, requestReplay, runReplays } = await import(
  '../../adapters/engine/index.js'
);
const { runSweeps } = await import('../../jobs/intervals.js');
const { sweep } = await import('../../jobs/retention.js');
const { readSettings, updateSettings } = await import('../settings/index.js');
const { createSensor } = await import('../sensors/index.js');
const { saveAlert } = await import('./index.js');

const START = Date.UTC(2026, 4, 4, 8);
const DAY = 86_400_000;
const at = (ms: number) => new Date(START + ms);
const fix = (ms: number): IngestPosition => ({
  ident: 'outage',
  timestamp: at(ms).toISOString(),
  receivedAt: at(ms).toISOString(),
  'position.latitude': 59.33,
  'position.longitude': 18.06,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true },
});
async function send(ms: number) {
  vi.setSystemTime(at(ms + 5_000));
  await ingestBatch({
    gateway: 'test',
    sentAt: new Date().toISOString(),
    positions: [fix(ms)],
  });
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('tells the end of an outage that outlives several retention sweeps, then expires the pair', async () => {
  const kept = (await readSettings()).retentionDays;
  await updateSettings({ retentionDays: 1 });
  try {
    await db.insert(vehicle).values({ id: 'outage', ident: 'outage', name: 'Outage' });
    const saved = await saveAlert(
      {
        name: 'Outage',
        level: 'high',
        units: { unitIds: ['outage'], groupIds: [] },
        trigger: { kind: 'connection' },
        edges: ['start', 'end'],
        actions: [{ kind: 'task', assignee: null, note: '' }],
      },
      { id: null, name: 'Tester' },
    );
    if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
    await db
      .update(alert)
      .set({ triggerEditedAt: new Date(0) })
      .where(eq(alert.id, saved.id));
    await send(100_000);
    await runSweeps(at(10_860_000));

    for (const days of [2, 3, 4]) await sweep(at(days * DAY));
    expect(await db.select({ at: telemetry.at }).from(telemetry)).toEqual([{ at: at(100_000) }]);
    vi.setSystemTime(at(4 * DAY));
    await requestReplay('outage', new Date(0));
    await runSweeps(at(4 * DAY));

    await send(4 * DAY + 30_000);
    await runSweeps(at(4 * DAY + 60_000));
    expect(
      await db
        .select({ edge: alertFiring.edge, at: alertFiring.at, key: alertFiring.key })
        .from(alertFiring)
        .where(eq(alertFiring.alertId, saved.id))
        .orderBy(asc(alertFiring.at), asc(alertFiring.edge)),
    ).toEqual([
      {
        edge: 'start',
        at: at(100_000),
        key: `alert:${saved.id}:connectivity:start:outage::${at(100_000).toISOString()}`,
      },
      {
        edge: 'end',
        at: at(4 * DAY + 30_000),
        key: `alert:${saved.id}:connectivity:end:outage::${at(100_000).toISOString()}`,
      },
    ]);

    await sweep(at(40 * DAY));
    expect(await db.select().from(alertFiring).where(eq(alertFiring.alertId, saved.id))).toEqual(
      [],
    );
    expect(await db.select({ at: telemetry.at }).from(telemetry)).toEqual([
      { at: at(4 * DAY + 30_000) },
    ]);
  } finally {
    await updateSettings({ retentionDays: kept });
  }
});

it('expires the original start when a sensor replay shortened its later end duration', {
  timeout: 20_000,
}, async () => {
  const kept = (await readSettings()).retentionDays;
  await updateSettings({ retentionDays: 1 });
  try {
    await db.insert(vehicle).values({ id: 'sensor', ident: 'sensor', name: 'Sensor' });
    await createSensor('sensor', { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
    const saved = await saveAlert(
      {
        name: 'Sensor stayed on',
        level: 'high',
        units: { unitIds: ['sensor'], groupIds: [] },
        trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
        edges: ['start', 'end'],
        actions: [{ kind: 'task', assignee: null, note: '' }],
      },
      { id: null, name: 'Tester' },
    );
    if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
    await db
      .update(alert)
      .set({ triggerEditedAt: new Date(0) })
      .where(eq(alert.id, saved.id));
    const report = (ms: number, alarm: 0 | 1, received = ms + 5_000): IngestPosition => ({
      ...fix(ms),
      ident: 'sensor',
      receivedAt: at(received).toISOString(),
      params: { 'position.valid': true, 'io.alarm': alarm },
    });
    for (let ms = 0; ms <= 2 * DAY; ms += 10 * 60_000) {
      vi.setSystemTime(at(ms + 5_000));
      await ingestBatch({
        gateway: 'test',
        sentAt: at(ms + 5_000).toISOString(),
        positions: [report(ms, 1)],
      });
    }
    await sweep(at(2 * DAY));
    vi.setSystemTime(at(2 * DAY + 30 * 60_000));
    await ingestBatch({
      gateway: 'test',
      sentAt: at(2 * DAY + 30 * 60_000).toISOString(),
      positions: [report(2 * DAY - 29 * 60_000, 1, 2 * DAY + 30 * 60_000)],
    });
    expect((await pendingReplays(['sensor'])).has('sensor')).toBe(true);
    while ((await pendingReplays(['sensor'])).has('sensor')) await runReplays(at(3 * DAY));

    vi.setSystemTime(at(2 * DAY + 3_600_000 + 5_000));
    await ingestBatch({
      gateway: 'test',
      sentAt: at(2 * DAY + 3_600_000 + 5_000).toISOString(),
      positions: [report(2 * DAY + 3_600_000, 0)],
    });
    await runSweeps(at(4 * DAY));
    const before = await db.select().from(alertFiring).where(eq(alertFiring.alertId, saved.id));
    expect(before.some((f) => f.edge === 'start' && f.at.getTime() === START)).toBe(true);
    expect(before.filter((f) => f.edge === 'end')).not.toEqual([]);
    await sweep(at(40 * DAY));
    expect(await db.select().from(alertFiring).where(eq(alertFiring.alertId, saved.id))).toEqual(
      [],
    );
  } finally {
    await updateSettings({ retentionDays: kept });
  }
});
