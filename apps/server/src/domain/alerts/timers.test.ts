// What the server's clock closes and the schedule a fleet keeps: an end after silence, a unit gone
// quiet and back, and a window read in the install's time zone.
import type { AlertBody, IngestPosition } from '@fleetsight-core/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertFiring, vehicle } = await import('../../db/schema.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const { updateSettings } = await import('../settings/index.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { asc, eq } = await import('drizzle-orm');

/// Local 07:50 in Stockholm, summer time.
const START = Date.UTC(2026, 4, 4, 5, 50, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);

function fixes(ident: string, a: number, b: number, speed: number, step = 10): IngestPosition[] {
  const out: IngestPosition[] = [];
  for (let s = a; s <= b; s += step)
    out.push({
      ident,
      timestamp: at(s).toISOString(),
      receivedAt: at(s).toISOString(),
      'position.latitude': 59.33 + s / 100_000,
      'position.longitude': 18.06,
      'position.speed': speed,
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true, 'engine.ignition.status': true },
    });
  return out;
}

async function send(positions: IngestPosition[]) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(newest + 5_000);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}
async function sweep(second: number) {
  vi.setSystemTime(at(second));
  await runSweeps(at(second));
}
const unit = async (id: string) => await db.insert(vehicle).values({ id, ident: id, name: id });

async function made(body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>) {
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      ...body,
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}
const seen = async (alertId: string) =>
  (
    await db
      .select()
      .from(alertFiring)
      .where(eq(alertFiring.alertId, alertId))
      .orderBy(asc(alertFiring.at), asc(alertFiring.edge))
  ).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('fires the end of speeding that a silence closed', async () => {
  await unit('quiet');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['quiet'], groupIds: [] },
  });
  await send(fixes('quiet', 0, 50, 100));
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);
  await sweep(50 + 20 * 60);
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 50, 'fired'],
  ]);
});

it('fires a connection lost and restored', async () => {
  await unit('gone');
  const id = await made({
    trigger: { kind: 'connection' },
    units: { unitIds: ['gone'], groupIds: [] },
  });
  await send(fixes('gone', 0, 50, 0));
  await sweep(60);
  expect(await seen(id)).toEqual([]);
  await sweep(50 + 16 * 60);
  expect(await seen(id)).toEqual([['start', 50, 'fired']]);
  await send(fixes('gone', 3_000, 3_050, 0));
  await sweep(3_100);
  expect(await seen(id)).toEqual([
    ['start', 50, 'fired'],
    ['end', 3_000, 'fired'],
  ]);
});

it('holds a schedule in the install time zone across its local hours', async () => {
  expect(await updateSettings({ timezone: 'Europe/Stockholm' })).not.toHaveProperty('error');
  await unit('morning');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['morning'], groupIds: [] },
    filters: [
      { kind: 'schedule', days: [1, 2, 3, 4, 5, 6, 7], from: '08:00', to: '09:00', inside: true },
    ],
  });
  /// Local 07:50 to 09:10 at 100 km/h: the alert holds from 08:00 to the last fix before 09:00.
  const all = fixes('morning', 0, 80 * 60, 100, 60);
  for (let i = 0; i < all.length; i += 10) await send(all.slice(i, i + 10));
  expect(await seen(id)).toEqual([
    ['start', 10 * 60, 'fired'],
    ['end', 69 * 60, 'fired'],
  ]);
});
