// Moments fire as they are stored: an event received and a camera-health reason beginning or
// clearing, each once, checked against the alert's filters at the moment's own time.
import {
  type AlertAction,
  type AlertBody,
  DEVICE_FAULTS,
  faultName,
  type IngestBatch,
  type IngestPosition,
} from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/// Set to make the next firing of a camera moment throw, as a database gone away would.
const failing = vi.hoisted(() => ({ next: false }));
vi.mock('./moments.js', async (original) => {
  const real = await original<typeof import('./moments.js')>();
  return {
    ...real,
    fireMoments: async (...args: Parameters<typeof real.fireMoments>) => {
      if (failing.next && args[0].some((one) => one.kind === 'camera')) {
        failing.next = false;
        throw new Error('firing failed');
      }
      return await real.fireMoments(...args);
    },
  };
});

const camera = vi.hoisted(() => ({ requestFootage: vi.fn(), frameAt: vi.fn() }));
vi.mock('../media/index.js', async (real) => ({ ...(await real<object>()), ...camera }));
const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, event, organization, vehicle, zone } = await import(
  '../../db/schema.js'
);
const { runFirings } = await import('./act.js');
const { limits } = await import('../../config/limits.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { queueBatch } = await import('../ingest/index.js');
const { jobs } = await import('../../ports/index.js');
const { connectionJob } = await import('../../jobs/connection.js');
const { sweep } = await import('../../jobs/retention.js');
const { readSettings, updateSettings } = await import('../settings/index.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { asc, eq, inArray, sql } = await import('drizzle-orm');
const { acrossOrgs, withOrg } = await import('../../db/org.js');
const { valuesOf } = await import('./values.js');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();

const fix = (ident: string, second: number, speed = 0, params: Record<string, number> = {}) =>
  ({
    ident,
    timestamp: iso(second),
    receivedAt: iso(second),
    'position.latitude': 59.33,
    'position.longitude': 18.06,
    'position.speed': speed,
    'position.direction': 0,
    'position.altitude': 20,
    params: { 'position.valid': true, ...params },
  }) as IngestPosition;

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

/// Sent a few seconds after the newest thing in it, as a gateway would.
async function send(part: Omit<IngestBatch, 'gateway' | 'sentAt'>, second: number) {
  vi.setSystemTime(at(second + 5));
  return await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), ...part });
}
const unit = async (id: string) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, connected: true, lastSeenAt: at(0) });

const TASK = { kind: 'task', assignee: null, note: '' } as const;
async function made(body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>) {
  const saved = await saveAlert(
    { name: 'Test', level: 'high', actions: [TASK], edges: ['start'], ...body },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}
const firings = async (alertId: string) =>
  await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));
const seen = async (alertId: string) =>
  (await firings(alertId)).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);
const only = (id: string) => ({ unitIds: [id], groupIds: [] });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  camera.requestFootage.mockReset();
  camera.frameAt.mockReset();
});
afterEach(() => vi.useRealTimers());

it('fires an event of a listed type once, keyed by its row, and a redelivery fires nothing', async () => {
  await unit('ev');
  const id = await made({ trigger: { kind: 'event', types: ['fatigue'] }, units: only('ev') });
  const part = { events: [alarm('ev', 'a-1', 10), alarm('ev', 'a-2', 20, { type: 'phone' })] };
  await send(part, 20);
  const [stored] = await db.select().from(event).where(eq(event.key, 'ev:a-1'));
  const [one, ...more] = await firings(id);
  expect(more).toEqual([]);
  expect(one).toMatchObject({
    key: `alert:${id}:event:${stored?.id}`,
    edge: 'start',
    status: 'fired',
    at: at(10),
  });
  expect(one?.trigger).toMatchObject({ eventId: stored?.id, type: 'fatigue', speed: 30 });
  expect(
    await db
      .select()
      .from(alertAction)
      .where(eq(alertAction.firingId, one?.id ?? '')),
  ).toHaveLength(1);

  await send(part, 20);
  expect(await seen(id)).toEqual([['start', 10, 'fired']]);
  expect(
    await db
      .select()
      .from(alertAction)
      .where(eq(alertAction.firingId, one?.id ?? '')),
  ).toHaveLength(1);
});

it('hears a covered lens under its retired name, sent now or queued before an update', async () => {
  await unit('lens');
  const id = await made({
    trigger: { kind: 'event', types: ['lens_blocked'] },
    units: only('lens'),
  });
  const old = { type: 'camera_obstructed', severity: 3, detail: { byAlert: true, alarmLevel: 1 } };
  await send({ events: [alarm('lens', 'l-1', 10, old)] }, 10);
  await queueBatch({ gateway: 't', sentAt: iso(20), events: [alarm('lens', 'l-2', 20, old)] });
  await jobs().run('intake');
  const rows = await db.select().from(event).where(eq(event.ident, 'lens'));
  expect(rows).toHaveLength(2);
  for (const row of rows)
    expect(row).toMatchObject({ type: 'lens_blocked', severity: 0, detail: { alarmLevel: 1 } });
  expect(rows.some((row) => 'byAlert' in (row.detail as object))).toBe(false);
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['start', 20, 'fired'],
  ]);
});

it('tells every device fault apart by the reason its gateway names', async () => {
  await unit('fault');
  const units = only('fault');
  const types = ['device_fault'];
  const any = await made({ trigger: { kind: 'event', types }, units });
  const each = new Map<string, string>();
  for (const fault of DEVICE_FAULTS)
    each.set(fault, await made({ trigger: { kind: 'event', types, faults: [fault] }, units }));
  const events = [...DEVICE_FAULTS, 'wheel.off'].map((reason, i) =>
    alarm('fault', `d-${i}`, 10 * (i + 1), { type: 'device_fault', detail: { reason } }),
  );
  events.push(alarm('fault', 'd-bare', 200, { type: 'device_fault' }));
  await send({ events }, 200);
  await send({ events }, 201);

  /// A reason the catalog lacks, and none at all, reach only the alert that takes any fault.
  expect(await firings(any)).toHaveLength(events.length);
  for (const [i, fault] of DEVICE_FAULTS.entries()) {
    const heard = await firings(each.get(fault) ?? '');
    expect(heard).toMatchObject([{ at: at(10 * (i + 1)), status: 'fired', trigger: { fault } }]);
    const [firing] = heard;
    if (!firing) throw new Error(`${fault} fired nothing`);
    expect((await valuesOf(firing, null)).event).toBe(`Device fault: ${faultName(fault)}`);
  }
});

it('leaves the other types beside a narrowed device fault alone', async () => {
  await unit('mixed');
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue', 'device_fault'], faults: ['video.blind.alarm'] },
    units: only('mixed'),
  });
  const fault = (key: string, second: number, reason: string) =>
    alarm('mixed', key, second, { type: 'device_fault', detail: { reason } });
  await send(
    {
      events: [
        alarm('mixed', 'm-1', 10),
        fault('m-2', 20, 'video.loss.alarm'),
        fault('m-3', 30, 'video.blind.alarm'),
      ],
    },
    30,
  );
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['start', 30, 'fired'],
  ]);
});

it("fires a device fault for its own organisation's alerts only", async () => {
  await acrossOrgs(() =>
    db.insert(organization).values([
      { id: 'df-a', name: 'A' },
      { id: 'df-b', name: 'B' },
    ]),
  );
  const trigger = {
    kind: 'event' as const,
    types: ['device_fault'],
    faults: ['video.loss.alarm' as const],
  };
  const a = await withOrg('df-a', async () => {
    await unit('df-cam');
    return await made({ trigger });
  });
  const b = await withOrg('df-b', () => made({ trigger }));
  const lost = { type: 'device_fault', detail: { reason: 'video.loss.alarm' } };
  await withOrg('df-a', () => send({ events: [alarm('df-cam', 'o-1', 10, lost)] }, 10));
  const heard = await acrossOrgs(() =>
    db
      .select({ alert: alertFiring.alertId, org: alertFiring.orgId })
      .from(alertFiring)
      .where(inArray(alertFiring.alertId, [a, b])),
  );
  expect(heard).toEqual([{ alert: a, org: 'df-a' }]);
  expect(await withOrg('df-b', () => firings(a))).toEqual([]);
});

it('holds an event to its channel', async () => {
  await unit('chan');
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue'], channel: 2 },
    units: only('chan'),
  });
  await send({ events: [alarm('chan', 'c-1', 10, { channel: 1 })] }, 10);
  await send({ events: [alarm('chan', 'c-2', 20)] }, 20);
  expect(await seen(id)).toEqual([]);
  await send({ events: [alarm('chan', 'c-3', 30, { channel: 2 })] }, 30);
  expect(await seen(id)).toEqual([['start', 30, 'fired']]);
});

it('checks a speed filter at the event, from the fix nearest it when the event has none', async () => {
  await unit('fast');
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('fast'),
    filters: [{ kind: 'speed', test: 'above', above: 50 }],
  });
  await send({ events: [alarm('fast', 'f-1', 10, { speedKmh: 20 })] }, 10);
  await send({ events: [alarm('fast', 'f-2', 20, { speedKmh: 80 })] }, 20);
  await send({ positions: [fix('fast', 30, 90), fix('fast', 60, 10)] }, 60);
  await send({ events: [alarm('fast', 'f-3', 31, { speedKmh: null })] }, 61);
  await send({ events: [alarm('fast', 'f-4', 59, { speedKmh: null })] }, 62);
  expect(await seen(id)).toEqual([
    ['start', 20, 'fired'],
    ['start', 31, 'fired'],
  ]);
});

it('checks a sensor filter at the event against the readings of that time', async () => {
  await unit('door');
  await sensors.createSensor('door', { name: 'Door', type: 'customDigital', formula: 'io.door' });
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('door'),
    filters: [{ kind: 'sensor', sensor: 'Door', test: 'on' }],
  });
  await send(
    { positions: [fix('door', 10, 0, { 'io.door': 1 }), fix('door', 30, 0, { 'io.door': 0 })] },
    30,
  );
  await send({ events: [alarm('door', 'd-1', 20), alarm('door', 'd-2', 40)] }, 40);
  expect(await seen(id)).toEqual([['start', 20, 'fired']]);
});

it('checks a schedule at the event in the install time zone', async () => {
  expect(await updateSettings({ timezone: 'Europe/Stockholm' })).not.toHaveProperty('error');
  await unit('sched');
  /// START is 08:00 UTC, 10:00 in Stockholm.
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('sched'),
    filters: [
      { kind: 'schedule', days: [1, 2, 3, 4, 5, 6, 7], from: '10:00', to: '10:30', inside: true },
    ],
  });
  await send({ events: [alarm('sched', 's-1', 60), alarm('sched', 's-2', 31 * 60)] }, 31 * 60);
  expect(await seen(id)).toEqual([['start', 60, 'fired']]);
  await updateSettings({ timezone: 'UTC' });
});

const health = (ident: string, second: number, more: Record<string, unknown>) => ({
  health: [{ ident, at: iso(second), ...more }],
});

it('fires a camera reason from the notice once when it begins and once when it clears', async () => {
  await unit('card');
  const id = await made({
    trigger: { kind: 'camera', reasons: ['storage', 'channel_lost'] },
    units: only('card'),
    edges: ['start', 'end'],
  });
  await send(health('card', 10, { sd: 'failing' }), 10);
  await send(health('card', 20, { sd: 'failing' }), 20);
  await send(health('card', 30, { lostChannels: [2] }), 30);
  await send(health('card', 40, { sd: 'ok', lostChannels: [] }), 40);
  await send(health('card', 50, { sd: 'ok' }), 50);
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['start', 30, 'fired'],
    ['end', 40, 'fired'],
    ['end', 40, 'fired'],
  ]);
  const keys = (await firings(id)).map((f) => f.key);
  expect(keys).toContain(`alert:${id}:camera:card:storage:${iso(10)}`);
  expect(keys).toContain(`alert:${id}:camera:card:storage:${iso(10)}:end`);
  expect(keys).toContain(`alert:${id}:camera:card:channel_lost:2:${iso(30)}`);
  const end = (await firings(id)).find((f) => f.key.endsWith(`storage:${iso(10)}:end`));
  expect(end?.trigger).toMatchObject({ reason: 'storage', duration: 30 });
});

it('fires a Storage sensor reason once, and a notice beside the sensor fires nothing', async () => {
  await unit('both');
  await sensors.createSensor('both', { name: 'Card', type: 'storage', formula: 'io.card' });
  const id = await made({
    trigger: { kind: 'camera', reasons: ['storage'] },
    units: only('both'),
    edges: ['start', 'end'],
  });
  await send({ positions: [fix('both', 10, 0, { 'io.card': 0 })] }, 10);
  await send(health('both', 15, { sd: 'failing' }), 15);
  expect(await seen(id)).toEqual([]);
  await send({ positions: [fix('both', 20, 0, { 'io.card': 1 })] }, 20);
  await send({ positions: [fix('both', 30, 0, { 'io.card': 1 })] }, 30);
  await send({ positions: [fix('both', 40, 0, { 'io.card': 0 })] }, 40);
  expect(await seen(id)).toEqual([
    ['start', 20, 'fired'],
    ['end', 40, 'fired'],
  ]);
});

it('fires offline once when the sweep closes a quiet connection, and its end when heard again', async () => {
  await unit('gone');
  await db
    .update(vehicle)
    .set({ lastActiveAt: at(0) })
    .where(eq(vehicle.id, 'gone'));
  const id = await made({
    trigger: { kind: 'camera', reasons: ['offline'] },
    units: only('gone'),
    edges: ['start', 'end'],
  });
  const quiet = (limits.connection.sessionIdle + limits.connection.reportGrace) / S;
  vi.setSystemTime(at(quiet + 60));
  await connectionJob.run(new AbortController().signal);
  await connectionJob.run(new AbortController().signal);
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);
  await send({ positions: [fix('gone', quiet + 120)] }, quiet + 120);
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', quiet + 120, 'fired'],
  ]);
});

it('keeps an offline start past retention until its end is told', async () => {
  const kept = (await readSettings()).retentionDays;
  await updateSettings({ retentionDays: 1 });
  try {
    await unit('winter');
    await db
      .update(vehicle)
      .set({ lastActiveAt: at(0) })
      .where(eq(vehicle.id, 'winter'));
    const id = await made({
      trigger: { kind: 'camera', reasons: ['offline'] },
      units: only('winter'),
      edges: ['start', 'end'],
    });
    const quiet = (limits.connection.sessionIdle + limits.connection.reportGrace) / S;
    vi.setSystemTime(at(quiet + 60));
    await connectionJob.run(new AbortController().signal);
    expect(await seen(id)).toEqual([['start', 0, 'fired']]);
    const later = 2 * 86_400;
    vi.setSystemTime(at(later));
    await sweep(at(later));
    expect(await seen(id)).toEqual([['start', 0, 'fired']]);
    await send({ positions: [fix('winter', later + 10)] }, later + 10);
    expect(await seen(id)).toEqual([
      ['start', 0, 'fired'],
      ['end', later + 10, 'fired'],
    ]);
  } finally {
    await updateSettings({ retentionDays: kept });
  }
});

it('fires offline on the next sweep when firing it failed', async () => {
  await unit('lost');
  await db
    .update(vehicle)
    .set({ lastActiveAt: at(0) })
    .where(eq(vehicle.id, 'lost'));
  const id = await made({ trigger: { kind: 'camera', reasons: ['offline'] }, units: only('lost') });
  vi.setSystemTime(at((limits.connection.sessionIdle + limits.connection.reportGrace) / S + 60));
  failing.next = true;
  await expect(connectionJob.run(new AbortController().signal)).rejects.toThrow('firing failed');
  expect(await seen(id)).toEqual([]);
  await connectionJob.run(new AbortController().signal);
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);
});

it('fires offline from an offline notice once', async () => {
  await unit('off');
  const id = await made({ trigger: { kind: 'camera', reasons: ['offline'] }, units: only('off') });
  await send({ positions: [fix('off', 10)] }, 10);
  await send(health('off', 20, { online: false }), 20);
  await send(health('off', 30, { online: false }), 30);
  expect(await seen(id)).toEqual([['start', 10, 'fired']]);
});

it('records an event that arrives past the allowed delay as late, with no action', async () => {
  await unit('slow');
  const id = await made({ trigger: { kind: 'event', types: ['fatigue'] }, units: only('slow') });
  await send({ events: [alarm('slow', 'l-1', 10)] }, 10 + limits.firings.latest / S + 60);
  expect(await seen(id)).toEqual([['start', 10, 'late']]);
  const [late] = await firings(id);
  expect(
    await db
      .select()
      .from(alertAction)
      .where(eq(alertAction.firingId, late?.id ?? '')),
  ).toEqual([]);
});

it('pulls only a clip and still from an event whose row just arrived late', async () => {
  await unit('lateev');
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 5,
    afterS: 10,
    quality: 'hd',
    mode: 'now',
  };
  const image: AlertAction = { kind: 'image', channels: [1] };
  const id = await made({
    trigger: { kind: 'event', types: ['fatigue'] },
    units: only('lateev'),
    actions: [TASK, video, image],
  });
  const now = at(3 * 3_600 + 100);
  vi.setSystemTime(now);
  await ingestBatch({
    gateway: 't',
    sentAt: now.toISOString(),
    events: [{ ...alarm('lateev', 'late-e', 10), receivedAt: now.toISOString() }],
  });
  const [late] = await firings(id);
  expect(late?.status).toBe('late');
  const actions = await db
    .select()
    .from(alertAction)
    .where(eq(alertAction.firingId, late?.id ?? ''));
  expect(actions.map((a) => [a.kind, a.status])).toEqual([
    ['video', 'waiting'],
    ['image', 'waiting'],
  ]);

  camera.requestFootage.mockResolvedValue({ id: 'r-event' });
  camera.frameAt.mockResolvedValue({ jpeg: Buffer.from('jpeg'), mediaId: 'm-event' });
  await runFirings(now);
  expect(camera.requestFootage).toHaveBeenCalledWith(
    {
      vehicleId: 'lateev',
      channels: [1],
      from: iso(5),
      to: iso(20),
      quality: 'hd',
      mode: 'when_online',
    },
    { id: null, name: 'Test' },
    null,
  );
  expect(camera.frameAt).toHaveBeenCalledWith('lateev', 1, at(10), null);
});

it('fires a lens covered from the notice once at its onset and once at its clearing', async () => {
  await unit('lens-n');
  const id = await made({
    trigger: { kind: 'camera', reasons: ['lens_covered'] },
    units: only('lens-n'),
    edges: ['start', 'end'],
  });
  await send(health('lens-n', 10, { obstructed: true }), 10);
  await send(health('lens-n', 20, { obstructed: true }), 20);
  await send(health('lens-n', 30, { obstructed: false }), 30);
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);
});

it('dates a sensor lens uncovered by the start of its uncovered run', async () => {
  await unit('lens-s');
  await sensors.createSensor('lens-s', {
    name: 'Lens 1',
    type: 'lensCovered',
    formula: 'io.lens1',
    channel: 1,
  });
  const id = await made({
    trigger: { kind: 'camera', reasons: ['lens_covered'] },
    units: only('lens-s'),
    edges: ['start', 'end'],
  });
  await send({ positions: [fix('lens-s', 10, 0, { 'io.lens1': 1 })] }, 10);
  await send(
    {
      positions: [fix('lens-s', 20, 0, { 'io.lens1': 0 }), fix('lens-s', 30, 0, { 'io.lens1': 0 })],
    },
    30,
  );
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['end', 20, 'fired'],
  ]);
  const keys = (await firings(id)).map((f) => f.key);
  expect(keys).toContain(`alert:${id}:camera:lens-s:lens_covered:1:${iso(10)}:end`);
});

it('takes an end as its own start went, not as the newest start of the unit', async () => {
  await unit('two');
  const id = await made({
    trigger: { kind: 'camera', reasons: ['channel_lost'] },
    units: only('two'),
    edges: ['start', 'end'],
    timing: { capPerDay: 1 },
  });
  await send(health('two', 10, { lostChannels: [1] }), 10);
  await send(health('two', 20, { lostChannels: [1, 2] }), 20);
  await send(health('two', 30, { lostChannels: [2] }), 30);
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['start', 20, 'capped'],
    ['end', 30, 'fired'],
  ]);
});

it('fires a sensor reason on the repay when its firing failed after the write', async () => {
  await unit('repay');
  await sensors.createSensor('repay', { name: 'Card', type: 'storage', formula: 'io.card' });
  const id = await made({
    trigger: { kind: 'camera', reasons: ['storage'] },
    units: only('repay'),
  });
  vi.setSystemTime(at(15));
  failing.next = true;
  await queueBatch({
    gateway: 't',
    sentAt: new Date().toISOString(),
    positions: [fix('repay', 10, 0, { 'io.card': 1 })],
  });
  /// After the run the queueing asked for, which is the one that fails.
  await jobs().run('intake');
  expect(failing.next).toBe(false);
  expect(await seen(id)).toEqual([]);
  vi.setSystemTime(at(15 + limits.intake.longestWait / S + 1));
  await jobs().run('intake');
  expect(await seen(id)).toEqual([['start', 10, 'fired']]);
});

it('pairs an offline end with its start when a notice moved the onset in between', async () => {
  await unit('moved');
  await db
    .update(vehicle)
    .set({ lastActiveAt: at(0) })
    .where(eq(vehicle.id, 'moved'));
  const id = await made({
    trigger: { kind: 'camera', reasons: ['offline'] },
    units: only('moved'),
    edges: ['start', 'end'],
  });
  const quiet = (limits.connection.sessionIdle + limits.connection.reportGrace) / S;
  vi.setSystemTime(at(quiet + 60));
  await connectionJob.run(new AbortController().signal);
  /// Still offline, but it says it was last active later than the sweep took it to be.
  await send(health('moved', quiet + 70, { online: false, lastActiveAt: iso(30) }), quiet + 70);
  await send({ positions: [fix('moved', quiet + 120)] }, quiet + 120);
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', quiet + 120, 'fired'],
  ]);
  const [start, end] = await firings(id);
  expect(end?.key).toBe(`${start?.key}:end`);
  expect(end?.trigger).toMatchObject({ since: iso(0), duration: quiet + 120 });
});

/// A circle of 200 m round the fixes' point, named `Depot`.
async function depot(id: string) {
  /// Names are unique: an earlier test's zone of this name steps aside, keeping its place.
  await db
    .update(zone)
    .set({ name: sql`${zone.name} || ' ' || ${zone.id}` })
    .where(sql`lower(${zone.name}) = lower(${'Depot'})`);
  await db.insert(zone).values({
    id,
    name: 'Depot',
    kind: 'circle',
    centerLat: 59.33,
    centerLon: 18.06,
    radiusM: 200,
    colour: '#336699',
  });
  return id;
}

it("checks a zone filter at the event's fix, and an event with no fix holds neither side", async () => {
  await unit('zev');
  const place = await depot('zev-depot');
  const where = (inside: boolean) => ({
    kind: 'zone' as const,
    zoneIds: [place],
    groupIds: [],
    inside,
  });
  const trigger = { kind: 'event' as const, types: ['fatigue'] };
  const inside = await made({ trigger, units: only('zev'), filters: [where(true)] });
  const outside = await made({ trigger, units: only('zev'), filters: [where(false)] });
  await send(
    {
      events: [
        alarm('zev', 'z-in', 10, { lat: 59.33, lon: 18.06 }),
        alarm('zev', 'z-out', 20),
        alarm('zev', 'z-none', 30, { lat: null, lon: null }),
      ],
    },
    30,
  );
  expect(await seen(inside)).toEqual([['start', 10, 'fired']]);
  expect((await firings(inside))[0]?.trigger).toMatchObject({ zone: 'Depot' });
  expect(await seen(outside)).toEqual([['start', 20, 'fired']]);
  expect((await firings(outside))[0]?.trigger).not.toHaveProperty('zone');
});

it('reads the fix nearest a camera moment for its zone filter', async () => {
  await unit('zcam');
  const place = await depot('zcam-depot');
  const id = await made({
    trigger: { kind: 'camera', reasons: ['storage'] },
    units: only('zcam'),
    filters: [{ kind: 'zone', zoneIds: [place], groupIds: [], inside: true }],
  });
  await send({ positions: [fix('zcam', 5)] }, 5);
  await send(health('zcam', 10, { sd: 'failing' }), 10);
  expect(await seen(id)).toEqual([['start', 10, 'fired']]);
  expect((await firings(id))[0]?.trigger).toMatchObject({ reason: 'storage', zone: 'Depot' });
});
