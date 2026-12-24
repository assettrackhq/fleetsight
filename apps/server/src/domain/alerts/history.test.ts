// An alert run over one unit's stored history: the engine, the events and the gaps between fixes
// read in memory, cooldown and cap judged from an empty start, and nothing written.
import { randomUUID } from 'node:crypto';
import type { AlertBody, IngestBatch, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alertAction, alertFiring, calcState, interval, vehicle, zone } = await import(
  '../../db/schema.js'
);
const { limits } = await import('../../config/limits.js');
const { DAY_MS } = await import('../../config/time.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { readSettings, updateSettings } = await import('../settings/index.js');
const { saveAlert, testAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { judge } = await import('./judge.js');
const { count, sql } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();

/// A fix every 10 s from `a` to `b`, at the speed `speedAt` gives.
function fixes(ident: string, a: number, b: number, speedAt: (s: number) => number) {
  const out: IngestPosition[] = [];
  for (let s = a; s <= b; s += 10)
    out.push({
      ident,
      timestamp: iso(s),
      receivedAt: iso(s),
      'position.latitude': 59.33 + s / 100_000,
      'position.longitude': 18.06,
      'position.speed': speedAt(s),
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true },
    });
  return out;
}

const alarm = (ident: string, key: string, second: number, more: Record<string, unknown> = {}) => ({
  key,
  ident,
  type: 'fatigue',
  severity: 2,
  confidence: 0.9,
  occurredAt: iso(second),
  receivedAt: iso(second),
  lat: 59,
  lon: 18,
  speedKmh: 30,
  source: 'camera',
  ...more,
});

async function send(part: Omit<IngestBatch, 'gateway' | 'sentAt'>, second: number) {
  vi.setSystemTime(at(second + 5));
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), ...part });
}
const unit = async (id: string) => await db.insert(vehicle).values({ id, ident: id, name: id });

const TASK = { kind: 'task', assignee: null, note: '' } as const;
const body = (more: Partial<AlertBody> & Pick<AlertBody, 'trigger'>): AlertBody => ({
  name: 'Test',
  level: 'high',
  actions: [TASK],
  edges: ['start'],
  ...more,
});

const rows = async () => ({
  firings: (await db.select({ n: count() }).from(alertFiring))[0]?.n,
  actions: (await db.select({ n: count() }).from(alertAction))[0]?.n,
  intervals: (await db.select({ n: count() }).from(interval))[0]?.n,
  states: (await db.select({ n: count() }).from(calcState))[0]?.n,
});

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('judges cooldown, cap and ends in memory', () => {
  const day = (hhmm: string) => new Date(`2026-05-04T${hhmm}:00.000Z`);
  const found = ['08:00', '08:05', '08:30', '09:00'].flatMap((hhmm) => {
    const began = day(hhmm);
    return [
      { at: began, edge: 'start' as const, trigger: {} },
      { at: new Date(began.getTime() + 60_000), edge: 'end' as const, trigger: {}, began },
    ];
  });
  const draft = {
    edges: ['start', 'end'] as ('start' | 'end')[],
    timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 10, capPerDay: 2 },
    activeFrom: null,
    activeTo: null,
  };
  expect(
    judge(found, draft, 'UTC').map((f) => [f.at.toISOString().slice(11, 16), f.edge, f.status]),
  ).toEqual([
    ['08:00', 'start', 'fired'],
    ['08:01', 'end', 'fired'],
    ['08:05', 'start', 'cooled'],
    ['08:06', 'end', 'cooled'],
    ['08:30', 'start', 'fired'],
    ['08:31', 'end', 'fired'],
    ['09:00', 'start', 'capped'],
    ['09:01', 'end', 'capped'],
  ]);
});

it('finds a speed episode in stored fixes and writes nothing', async () => {
  await unit('van');
  await send({ positions: fixes('van', 0, 240, (s) => (s >= 60 && s < 180 ? 100 : 50)) }, 240);
  const now = at(3600);
  const fast = body({
    name: 'Fast',
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 30 },
    edges: ['start', 'end'],
  });
  const before = await rows();
  const test = await testAlert(fast, 'van', 1, now);
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  expect(test.firings.map((f) => [f.edge, f.status])).toEqual([
    ['start', 'fired'],
    ['end', 'fired'],
  ]);
  expect(test.firings[1]?.trigger.maxSpeed).toBe(100);
  expect([test.total, test.more]).toEqual([2, false]);
  expect(test.from).toBe(new Date(now.getTime() - DAY_MS).toISOString());
  expect(await rows()).toEqual(before);

  /// A saved alert is tested by its id, from what it stores.
  const saved = await saveAlert(fast, { id: null, name: 'Tester' });
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  const stored = await rows();
  const again = await testAlert(saved.id, 'van', 1, now);
  if (!again || 'error' in again) throw new Error(JSON.stringify(again));
  expect(again.firings).toEqual(test.firings);
  expect(await rows()).toEqual(stored);
});

it('matches stored events with their filters at the moment', async () => {
  await unit('ev');
  await send(
    {
      events: [alarm('ev', 'e-1', 10, { speedKmh: 10 }), alarm('ev', 'e-2', 20, { speedKmh: 60 })],
    },
    20,
  );
  const test = await testAlert(
    body({
      trigger: { kind: 'event', types: ['fatigue'] },
      filters: [{ kind: 'speed', test: 'above', above: 50 }],
    }),
    'ev',
    1,
    at(3600),
  );
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  expect(test.firings.map((f) => [f.at, f.edge, f.status, f.trigger.speed])).toEqual([
    [at(20).toISOString(), 'start', 'fired', 60],
  ]);
});

it('finds lost connections in gaps between stored fixes', async () => {
  await unit('gap');
  await send({ positions: fixes('gap', 0, 60, () => 0) }, 60);
  await send({ positions: fixes('gap', 7260, 7320, () => 0) }, 7320);
  const test = await testAlert(
    body({ trigger: { kind: 'connection' }, edges: ['start', 'end'] }),
    'gap',
    1,
    at(7380),
  );
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  expect(test.firings.map((f) => [f.at, f.edge, f.status, f.trigger.duration])).toEqual([
    [at(60).toISOString(), 'start', 'fired', undefined],
    [at(7260).toISOString(), 'end', 'fired', 7200],
  ]);
});

it("refuses a camera trigger and days past the install's most", async () => {
  await unit('cam');
  const camera = body({ trigger: { kind: 'camera', reasons: ['offline'] } });
  expect(await testAlert(camera, 'cam', 1, at(0))).toEqual({
    error: 'a camera keeps no history of its health, so a camera alert cannot be tested',
  });
  const speed = body({ trigger: { kind: 'speed', test: 'above', above: 90 } });
  expect(await testAlert(speed, 'cam', 32, at(0))).toEqual({ error: 'days: 1 to 31' });
  expect(await testAlert(speed, 'nobody', 1, at(0))).toBeNull();
});

it('tests a webhook alert with no secret set, since a test runs no actions', async () => {
  await unit('hook');
  const hook = body({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    actions: [{ kind: 'webhook', url: 'https://example.com/in' }],
  });
  const test = await testAlert(hook, 'hook', 1, at(0));
  expect(test && 'firings' in test ? test.firings : test).toEqual([]);
});

it('answers no firings, from floored at retention, for a unit with nothing stored', async () => {
  await unit('empty');
  const kept = (await readSettings()).retentionDays;
  await updateSettings({ retentionDays: 7 });
  try {
    const now = at(0);
    const test = await testAlert(
      body({ trigger: { kind: 'trip' }, edges: ['start', 'end'] }),
      'empty',
      31,
      now,
    );
    expect(test).toEqual({
      from: new Date(now.getTime() - 7 * DAY_MS).toISOString(),
      to: now.toISOString(),
      firings: [],
      total: 0,
      more: false,
    });
  } finally {
    await updateSettings({ retentionDays: kept });
  }
});

it('lists at most FS_ALERT_TEST_MOST and says how many there were', async () => {
  await unit('many');
  await send(
    { events: [alarm('many', 'm-1', 10), alarm('many', 'm-2', 20), alarm('many', 'm-3', 30)] },
    30,
  );
  const most = limits.firings.testMost;
  (limits.firings as { testMost: number }).testMost = 2;
  try {
    const test = await testAlert(
      body({ trigger: { kind: 'event', types: ['fatigue'] } }),
      'many',
      1,
      at(3600),
    );
    if (!test || 'error' in test) throw new Error(JSON.stringify(test));
    expect([test.firings.length, test.total, test.more]).toEqual([2, 3, true]);
  } finally {
    (limits.firings as { testMost: number }).testMost = most;
  }
});

it('tests a zone alert over stored fixes, naming each zone, writing nothing', async () => {
  await unit('zh');
  await db
    .update(zone)
    .set({ name: sql`${zone.name} || ' ' || ${zone.id}` })
    .where(sql`lower(${zone.name}) = 'depot'`);
  await db.insert(zone).values({
    id: 'zh-depot',
    name: 'Depot',
    kind: 'circle',
    centerLat: 59.33,
    centerLon: 18.06,
    radiusM: 200,
    colour: '#336699',
  });
  const through = fixes('zh', 0, 500, () => 30).map((p) => ({
    ...p,
    'position.latitude': 59.327 + ((Date.parse(p.timestamp) - START) / S) * 0.00002,
  }));
  await send({ positions: through }, 500);
  const before = await rows();
  const test = await testAlert(
    body({
      trigger: { kind: 'zone', zoneIds: ['zh-depot'], groupIds: [], inside: true },
      edges: ['start', 'end'],
      timing: { forAtLeastS: 0, ignoreUnderS: 0 },
    }),
    'zh',
    1,
    at(3600),
  );
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  expect(test.firings.map((f) => [f.edge, f.status, f.trigger.zone, f.trigger.zoneId])).toEqual([
    ['start', 'fired', 'Depot', 'zh-depot'],
    ['end', 'fired', 'Depot', 'zh-depot'],
  ]);
  expect(await rows()).toEqual(before);
});

it('judges an end by the start of its own zone', () => {
  const t = (minute: number) => new Date(Date.UTC(2026, 4, 4, 8, minute));
  const found = [
    { at: t(0), edge: 'start' as const, trigger: { zoneId: 'A' } },
    { at: t(1), edge: 'start' as const, trigger: { zoneId: 'B' } },
    { at: t(2), edge: 'end' as const, trigger: { zoneId: 'A' }, began: t(0) },
  ];
  const draft = {
    edges: ['start', 'end'] as ('start' | 'end')[],
    timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 0, capPerDay: 1 },
    activeFrom: null,
    activeTo: null,
  };
  /// The cap counts each zone's episodes on its own, as the live firings do.
  expect(judge(found, draft, 'UTC').map((f) => [f.edge, f.trigger.zoneId, f.status])).toEqual([
    ['start', 'A', 'fired'],
    ['start', 'B', 'fired'],
    ['end', 'A', 'fired'],
  ]);
  const cooling = { ...draft, timing: { ...draft.timing, cooldownMin: 10, capPerDay: null } };
  const again = [...found, { at: t(3), edge: 'start' as const, trigger: { zoneId: 'A' } }];
  expect(judge(again, cooling, 'UTC').map((f) => [f.edge, f.trigger.zoneId, f.status])).toEqual([
    ['start', 'A', 'fired'],
    ['start', 'B', 'fired'],
    ['end', 'A', 'fired'],
    ['start', 'A', 'cooled'],
  ]);
});

/// A circle of 200 m round `lat` on the fixes' meridian.
async function circle(id: string, name: string, lat: number) {
  /// Names are unique: an earlier test's zone of this name steps aside, keeping its place.
  await db
    .update(zone)
    .set({ name: sql`${zone.name} || ' ' || ${zone.id}` })
    .where(sql`lower(${zone.name}) = lower(${name})`);
  await db.insert(zone).values({
    id,
    name,
    kind: 'circle',
    centerLat: lat,
    centerLon: 18.06,
    radiusM: 200,
    colour: '#336699',
  });
}

it('reports no end for a zone an end-only alert does not name, though the unit sat in it', async () => {
  await unit('eo');
  await circle('eo-depot', 'Depot', 59.33);
  await circle('eo-shop', 'Shop', 59.3305);
  const through = fixes('eo', 0, 500, () => 30).map((p) => ({
    ...p,
    'position.latitude': 59.327 + ((Date.parse(p.timestamp) - START) / S) * 0.00002,
  }));
  await send({ positions: through }, 500);
  const test = await testAlert(
    body({
      trigger: { kind: 'zone', zoneIds: ['eo-depot'], groupIds: [], inside: true },
      edges: ['end'],
      timing: { forAtLeastS: 0, ignoreUnderS: 0 },
    }),
    'eo',
    1,
    at(3600),
  );
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  expect(test.firings.map((f) => [f.edge, f.trigger.zoneId])).toEqual([['end', 'eo-depot']]);
});

it('holds a speed trigger to an inside zone filter over stored fixes', async () => {
  await unit('sz');
  /// A UUID: the engine's geofence selector names zones by one.
  const depot = randomUUID();
  await circle(depot, 'Depot', 59.33);
  /// 100 km/h all the way, through the zone and out of it.
  const through = fixes('sz', 0, 500, () => 100).map((p) => ({
    ...p,
    'position.latitude': 59.327 + ((Date.parse(p.timestamp) - START) / S) * 0.00002,
  }));
  await send({ positions: through }, 500);
  const test = await testAlert(
    body({
      trigger: { kind: 'speed', test: 'above', above: 90 },
      filters: [{ kind: 'zone', zoneIds: [depot], groupIds: [], inside: true }],
      edges: ['start', 'end'],
      timing: { forAtLeastS: 0, ignoreUnderS: 0 },
    }),
    'sz',
    1,
    at(3600),
  );
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  /// Inside the 200 m round the centre: from about 60 s to about 240 s.
  const seen = test.firings.map((f) => [f.edge, (Date.parse(f.at) - START) / S]);
  expect(seen.map(([edge]) => edge)).toEqual(['start', 'end']);
  const [start, end] = seen.map(([, s]) => s as number);
  expect(start).toBeGreaterThanOrEqual(50);
  expect(start).toBeLessThanOrEqual(70);
  expect(end).toBeGreaterThanOrEqual(230);
  expect(end).toBeLessThanOrEqual(250);
});

it('finds a sensor alarm on a unit that never had a place over its stored messages', async () => {
  await unit('no-place');
  await sensors.createSensor('no-place', {
    name: 'Alarm',
    type: 'customDigital',
    formula: 'io.alarm',
  });
  const placeless = (second: number, alarm: boolean): IngestPosition => ({
    ident: 'no-place',
    timestamp: iso(second),
    receivedAt: iso(second),
    'position.latitude': 0,
    'position.longitude': 0,
    'position.speed': 0,
    'position.direction': 0,
    'position.altitude': 0,
    params: { 'position.valid': true, 'io.alarm': alarm },
  });
  await send({ positions: [placeless(0, true), placeless(10, true), placeless(20, false)] }, 20);
  const test = await testAlert(
    body({
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      edges: ['start', 'end'],
    }),
    'no-place',
    1,
    at(3600),
  );
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  expect(test.firings.map((f) => [f.edge, f.at, f.status])).toEqual([
    ['start', iso(0), 'fired'],
    ['end', iso(10), 'fired'],
  ]);
  for (const firing of test.firings) expect(firing.trigger).toMatchObject({ lat: null, lon: null });
});
