// An alert's state trigger is an engine calculator on the units it covers, and its starts and ends
// are firings: once per episode, live and in a recompute alike, late when the fixes come late.
import { randomUUID } from 'node:crypto';
import type { AlertAction, AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const camera = vi.hoisted(() => ({ requestFootage: vi.fn(), frameAt: vi.fn() }));
vi.mock('../media/index.js', async (real) => ({ ...(await real<object>()), ...camera }));
const { db } = await import('../../db/client.js');
const {
  alert,
  alertAction,
  alertFiring,
  calcState,
  interval,
  ORG,
  paramKeys,
  sensorChange,
  telemetry,
  unitGroup,
  unitGroupMember,
  user,
  vehicle,
  zone,
} = await import('../../db/schema.js');
const { runFirings } = await import('./act.js');
const { apply, ingestBatch } = await import('../ingest/ingest.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { limits } = await import('../../config/limits.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay, runReplays } = await import(
  '../../adapters/engine/index.js'
);
const { and, asc, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);

/// A fix every `step` seconds from `a` to `b`, at the speed `speedAt` gives.
function fixes(
  ident: string,
  a: number,
  b: number,
  speedAt: (second: number) => number,
  params: (second: number) => Record<string, number | boolean> = () => ({}),
  step = 10,
): IngestPosition[] {
  const out: IngestPosition[] = [];
  for (let s = a; s <= b; s += step)
    out.push({
      ident,
      timestamp: at(s).toISOString(),
      receivedAt: at(s).toISOString(),
      'position.latitude': 59.33 + s / 100_000,
      'position.longitude': 18.06,
      'position.speed': speedAt(s),
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true, 'jt808.status': 1, ...params(s) },
    });
  return out;
}

async function send(positions: IngestPosition[], late = 0) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(newest + 5_000 + late);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}
const unit = async (id: string, trip: Record<string, unknown> = {}) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip });

/// A message without a place: the receiver has no fix, but its parameters are still its own.
const placeless = (
  ident: string,
  second: number,
  params: Record<string, number | string | boolean> = {},
): IngestPosition => ({
  ident,
  timestamp: at(second).toISOString(),
  receivedAt: at(second).toISOString(),
  'position.latitude': 0,
  'position.longitude': 0,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': true, 'jt808.status': 0, ...params },
});

const alarmSensor = async (id: string) =>
  await sensors.createSensor(id, {
    name: 'Alarm',
    type: 'customDigital',
    formula: 'io.alarm',
  });

/// The messages arrive now for moments that happened hours ago.
async function sendLate(positions: IngestPosition[], now: Date) {
  vi.setSystemTime(now);
  await ingestBatch({
    gateway: 't',
    sentAt: now.toISOString(),
    positions: positions.map((p) => ({ ...p, receivedAt: now.toISOString() })),
  });
}

const TASK = { kind: 'task', assignee: null, note: '' } as const;
/// An alert as a person saves it, made long ago so history is not before it.
async function made(body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>, id?: string) {
  const saved = await saveAlert(
    { name: 'Test', level: 'high', actions: [TASK], edges: ['start', 'end'], ...body },
    { id: null, name: 'Tester' },
    id,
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
const actionsOf = async (firingId: string) =>
  await db.select().from(alertAction).where(eq(alertAction.firingId, firingId));
const seen = async (alertId: string) =>
  (await firings(alertId)).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);
const atStart = (f: { at: Date }) => (f.at.getTime() - START) / S;

async function replayAll(id: string) {
  await requestReplay(id, new Date(0));
  while ((await pendingReplays([id])).has(id)) await runReplays(new Date());
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  camera.requestFootage.mockReset();
  camera.frameAt.mockReset();
});
afterEach(async () => {
  vi.useRealTimers();
  // A sweep reads every unit, so one left behind makes each later test slower. The other rows
  // name a unit by its id or ident without a foreign key, so they do not go with it.
  await db.delete(alertAction);
  await db.delete(alertFiring);
  await db.delete(alert);
  await db.delete(calcState);
  await db.delete(paramKeys);
  await db.delete(sensorChange);
  await db.delete(telemetry);
  await db.delete(vehicle);
});

it('fires once at the start and once at the end of speeding held longer than 30 s', async () => {
  await unit('fast');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 30 },
    units: { unitIds: ['fast'], groupIds: [] },
  });
  await send(fixes('fast', 0, 200, (s) => (s <= 120 ? (s === 60 ? 120 : 100) : 50)));

  expect(await seen(id)).toEqual([
    ['start', 40, 'fired'],
    ['end', 120, 'fired'],
  ]);
  const [start, end] = await firings(id);
  expect(start?.trigger).toMatchObject({ lat: expect.any(Number), lon: 18.06 });
  expect(end?.trigger).toMatchObject({ duration: 120, maxSpeed: 120, lon: 18.06 });
  expect(end?.key).toMatch(new RegExp(`^alert:${id}:alert-${id}:end:fast:`));
  for (const one of [start, end]) {
    const actions = await actionsOf(one?.id ?? '');
    expect(actions.map((a) => [a.index, a.kind, a.status, a.action])).toEqual([
      [0, 'task', 'waiting', TASK],
    ]);
  }

  /// A recompute walks the same fixes again and makes the same transitions.
  await replayAll('fast');
  expect(await seen(id)).toEqual([
    ['start', 40, 'fired'],
    ['end', 120, 'fired'],
  ]);
  expect((await db.select().from(alertAction)).length).toBe(2);
});

it('records a day of buffered fixes as late and runs nothing', async () => {
  await unit('buffered');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['buffered'], groupIds: [] },
  });
  await send(
    fixes('buffered', 0, 100, (s) => (s <= 50 ? 100 : 40)),
    24 * 3_600 * S,
  );
  const rows = await firings(id);
  expect(rows.map((f) => f.status)).toEqual(['late', 'late']);
  for (const one of rows) expect(await actionsOf(one.id)).toEqual([]);
});

it('pulls only a clip and still from a speed alert whose messages arrive three hours late', async () => {
  await unit('latevan');
  await db.insert(user).values({
    id: 'late-watcher',
    email: 'late-watcher@fleet.test',
    passwordHash: '',
  });
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 10,
    afterS: 20,
    quality: 'sd',
    mode: 'now',
  };
  const image: AlertAction = { kind: 'image', channels: [1] };
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['latevan'], groupIds: [] },
    edges: ['start'],
    actions: [
      TASK,
      { kind: 'push', to: { userIds: ['late-watcher'], roles: [], groupPeople: false } },
      { kind: 'popup', to: { userIds: ['late-watcher'], roles: [], groupPeople: false } },
      {
        kind: 'email',
        to: { userIds: [], roles: [], groupPeople: false },
        addresses: ['late@outside.test'],
        subject: 's',
        body: '',
      },
      { kind: 'webhook', url: 'https://hooks.example.com/late' },
      video,
      image,
    ],
  });
  const now = at(3 * 3_600 + 200);
  await sendLate(
    fixes('latevan', 0, 100, (s) => (s <= 50 ? 100 : 40)),
    now,
  );
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'late'],
  ]);
  const actions = await actionsOf(rows[0]?.id ?? '');
  expect(actions.map((a) => [a.index, a.kind, a.status])).toEqual([
    [5, 'video', 'waiting'],
    [6, 'image', 'waiting'],
  ]);

  camera.requestFootage.mockResolvedValue({ id: 'r-late' });
  camera.frameAt.mockResolvedValue({ jpeg: Buffer.from('jpeg'), mediaId: 'm-late' });
  await runFirings(now);
  expect(camera.requestFootage).toHaveBeenCalledWith(
    {
      vehicleId: 'latevan',
      channels: [1],
      from: new Date(START - 10 * S).toISOString(),
      to: new Date(START + 20 * S).toISOString(),
      quality: 'sd',
      mode: 'when_online',
    },
    { id: null, name: 'Test' },
    null,
  );
  expect(camera.frameAt).toHaveBeenCalledWith('latevan', 1, at(0), null);
  const done = await actionsOf(rows[0]?.id ?? '');
  expect(done.map((a) => [a.kind, a.status])).toEqual([
    ['video', 'done'],
    ['image', 'done'],
  ]);
});

it('pulls a clip for what a unit kept while away, after it was already live again', async () => {
  await unit('backagain');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['backagain'], groupIds: [] },
    edges: ['start'],
    actions: [
      TASK,
      { kind: 'video', channels: [1], beforeS: 10, afterS: 20, quality: 'sd', mode: 'now' },
    ],
  });
  const back = 3 * 3_600;
  await sendLate(
    fixes('backagain', back, back + 30, () => 40),
    at(back + 40),
  );
  await sendLate(
    fixes('backagain', 0, 100, (s) => (s <= 50 ? 100 : 40)),
    at(back + 60),
  );
  while ((await pendingReplays(['backagain'])).has('backagain')) await runReplays(at(back + 90));
  expect(await seen(id)).toEqual([['start', 0, 'late']]);
  const [late] = await firings(id);
  expect((await actionsOf(late?.id ?? '')).map((a) => [a.index, a.kind, a.status])).toEqual([
    [1, 'video', 'waiting'],
  ]);
});

it('pulls nothing for a recompute over old messages that arrived long ago', async () => {
  await unit('oldnews');
  await send(fixes('oldnews', 0, 100, (s) => (s <= 50 ? 100 : 40)));
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['oldnews'], groupIds: [] },
    edges: ['start'],
    actions: [
      { kind: 'video', channels: [1], beforeS: 10, afterS: 20, quality: 'sd', mode: 'now' },
      { kind: 'image', channels: [1] },
    ],
  });
  vi.setSystemTime(at(3 * 3_600 + 200));
  await replayAll('oldnews');
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, f.status])).toEqual([['start', 'late']]);
  expect(await actionsOf(rows[0]?.id ?? '')).toEqual([]);
});

it('cools and caps late episodes that pull, counting only late ones that pulled', async () => {
  await unit('latebatch');
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 10,
    afterS: 20,
    quality: 'sd',
    mode: 'now',
  };
  const scope = { unitIds: ['latebatch'], groupIds: [] };
  const trigger = { kind: 'speed', test: 'above', above: 90 } as const;
  const cooled = await made({
    trigger,
    units: scope,
    edges: ['start'],
    timing: { cooldownMin: 10 },
    actions: [video],
  });
  const capped = await made({
    trigger,
    units: scope,
    edges: ['start'],
    timing: { capPerDay: 2 },
    actions: [video],
  });
  const starts = [0, 60, 120, 180, 240];
  const fast = (s: number) => starts.some((e) => s >= e && s < e + 20);
  const now = at(3 * 3_600 + 400);
  await sendLate(
    fixes('latebatch', 0, 300, (s) => (fast(s) ? 100 : 40)),
    now,
  );
  const pulled = async (id: string) => {
    let actions = 0;
    for (const row of await firings(id)) actions += (await actionsOf(row.id)).length;
    return {
      statuses: (await firings(id)).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]),
      actions,
    };
  };
  expect(await pulled(cooled)).toEqual({
    statuses: [
      ['start', 0, 'late'],
      ['start', 60, 'cooled'],
      ['start', 120, 'cooled'],
      ['start', 180, 'cooled'],
      ['start', 240, 'cooled'],
    ],
    actions: 1,
  });
  expect(await pulled(capped)).toEqual({
    statuses: [
      ['start', 0, 'late'],
      ['start', 60, 'late'],
      ['start', 120, 'capped'],
      ['start', 180, 'capped'],
      ['start', 240, 'capped'],
    ],
    actions: 2,
  });
});

it('notifies for on-time speed fixes found in a queued late batch recompute', async () => {
  await unit('mixedspeed');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['mixedspeed'], groupIds: [] },
    edges: ['start'],
    actions: [TASK],
  });
  const point = (second: number, speed: number, latitude = 59.33 + second / 100_000) => ({
    ...fixes('mixedspeed', second, second, () => speed)[0]!,
    'position.latitude': latitude,
  });
  await sendLate([point(13, 100), placeless('mixedspeed', 32), point(48, 95)], at(63));
  await sendLate(
    [
      placeless('mixedspeed', 74),
      placeless('mixedspeed', 178),
      point(0, 105, 60.33),
      point(269, 10),
      point(294, 55),
    ],
    at(294),
  );
  await sendLate([point(336, 95)], at(336));
  while ((await pendingReplays(['mixedspeed'])).has('mixedspeed')) await runReplays(at(336));
  await runSweeps(at(400));
  expect(await pendingReplays(['mixedspeed'])).toHaveLength(0);

  const rows = await firings(id);
  const fresh = rows.filter((f) => f.edge === 'start' && atStart(f) === 336);
  expect(fresh.map((f) => f.status)).toEqual(['fired']);
  expect((await actionsOf(fresh[0]?.id ?? '')).map((a) => [a.kind, a.status])).toEqual([
    ['task', 'waiting'],
  ]);
  for (const late of rows.filter((f) => f.status === 'late'))
    expect(await actionsOf(late.id)).toEqual([]);
});

it('counts live firings against only fired rows, though late pulls used the day cap', async () => {
  await unit('mixedcap');
  await db.insert(user).values({
    id: 'mixed-watcher',
    email: 'mixed-watcher@fleet.test',
    passwordHash: '',
  });
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 10,
    afterS: 20,
    quality: 'sd',
    mode: 'now',
  };
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['mixedcap'], groupIds: [] },
    edges: ['start'],
    timing: { capPerDay: 2 },
    actions: [
      video,
      { kind: 'push', to: { userIds: ['mixed-watcher'], roles: [], groupPeople: false } },
    ],
  });
  const base = 3 * 3_600;
  const fast = (s: number) => [0, 60].some((e) => s >= e && s < e + 20);
  await sendLate(
    fixes('mixedcap', 0, 130, (s) => (fast(s) ? 100 : 40)),
    at(base + 300),
  );
  expect((await seen(id)).map(([, , status]) => status)).toEqual(['late', 'late']);
  await send(fixes('mixedcap', base + 400, base + 460, (s) => (s < base + 440 ? 100 : 40)));
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'late'],
    ['start', 60, 'late'],
    ['start', base + 400, 'fired'],
  ]);
  expect((await actionsOf(rows[2]?.id ?? '')).map((a) => a.kind)).toEqual(['video', 'push']);
});

it('pulls once when a second upload brings the earlier fixes of a late episode', async () => {
  await unit('bufferparts');
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 10,
    afterS: 20,
    quality: 'sd',
    mode: 'now',
  };
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['bufferparts'], groupIds: [] },
    edges: ['start'],
    actions: [video],
  });
  const now = at(3 * 3_600 + 400);
  await sendLate(
    fixes('bufferparts', 100, 300, (s) => (s < 200 ? 100 : 40)),
    now,
  );
  const first = await firings(id);
  expect(first.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 100, 'late'],
  ]);
  expect((await actionsOf(first[0]?.id ?? '')).map((a) => a.kind)).toEqual(['video']);

  await sendLate(
    fixes('bufferparts', 0, 90, () => 100),
    now,
  );
  while ((await pendingReplays(['bufferparts'])).has('bufferparts')) await runReplays(now);
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'late'],
    ['start', 100, 'late'],
  ]);
  expect(await actionsOf(rows[0]?.id ?? '')).toEqual([]);
  expect((await actionsOf(rows[1]?.id ?? '')).map((a) => a.kind)).toEqual(['video']);
});

it('lets an earlier late episode pull when a separate later episode already pulled', async () => {
  await unit('separate');
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 10,
    afterS: 20,
    quality: 'sd',
    mode: 'now',
  };
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['separate'], groupIds: [] },
    edges: ['start'],
    actions: [video],
  });
  const now = at(3 * 3_600 + 400);
  await sendLate(
    fixes('separate', 500, 700, (s) => (s < 600 ? 100 : 40)),
    now,
  );
  await sendLate(
    fixes('separate', 0, 200, (s) => (s < 100 ? 100 : 40)),
    now,
  );
  while ((await pendingReplays(['separate'])).has('separate')) await runReplays(now);
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'late'],
    ['start', 500, 'late'],
  ]);
  for (const row of rows) expect((await actionsOf(row.id)).map((a) => a.kind)).toEqual(['video']);
});

it('pulls a clip from a held batch whose receivedAt is two hours old when it arrives now', async () => {
  await unit('heldbatch');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['heldbatch'], groupIds: [] },
    edges: ['start'],
    actions: [
      { kind: 'video', channels: [1], beforeS: 10, afterS: 20, quality: 'sd', mode: 'now' },
    ],
  });
  await send(
    fixes('heldbatch', 0, 100, (s) => (s <= 50 ? 100 : 40)),
    2 * 3_600 * S,
  );
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'late'],
  ]);
  expect((await actionsOf(rows[0]?.id ?? '')).map((a) => a.kind)).toEqual(['video']);
});

it('keeps 91, 89, 91 one episode when a break under ignoreUnderS is ignored', async () => {
  await unit('wobble');
  const speed = (s: number) => (s <= 60 ? 91 : s <= 80 ? 89 : s <= 150 ? 91 : 50);
  const bridged = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { ignoreUnderS: 30 },
    units: { unitIds: ['wobble'], groupIds: [] },
  });
  const split = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['wobble'], groupIds: [] },
  });
  await send(fixes('wobble', 0, 200, speed));
  expect(await seen(bridged)).toEqual([
    ['start', 0, 'fired'],
    ['end', 150, 'fired'],
  ]);
  expect(await seen(split)).toEqual([
    ['start', 0, 'fired'],
    ['end', 60, 'fired'],
    ['start', 90, 'fired'],
    ['end', 150, 'fired'],
  ]);
});

it('follows the unit trip and idling, idling held longer than the alert asks', async () => {
  await unit('van');
  const scope = { unitIds: ['van'], groupIds: [] };
  const trip = await made({ trigger: { kind: 'trip' }, units: scope });
  const idle = await made({ trigger: { kind: 'idle' }, units: scope, edges: ['start'] });
  const long = await made({
    trigger: { kind: 'idle' },
    timing: { forAtLeastS: 600 },
    units: scope,
    edges: ['start'],
  });
  /// 15 minutes driving, 15 idling with the engine on, then parked with it off.
  await send([
    ...fixes('van', 0, 900, () => 50, undefined, 60),
    ...fixes('van', 960, 1800, () => 0, undefined, 60),
    ...fixes(
      'van',
      1860,
      2400,
      () => 0,
      () => ({ 'jt808.status': 0 }),
      60,
    ),
  ]);
  const trips = await firings(trip);
  /// The trip opens once moving has held its minute, and ends at its last moving fix.
  expect(await seen(trip)).toEqual([
    ['start', 60, 'fired'],
    ['end', 900, 'fired'],
  ]);
  expect(trips[1]?.trigger).toMatchObject({ distance: expect.any(Number), maxSpeed: 50 });
  /// Idling begins at the unit's idle minimum; the long alert waits until it is past 600 s.
  expect(await seen(idle)).toEqual([['start', 960 + 300, 'fired']]);
  expect(await seen(long)).toEqual([['start', 960 + 660, 'fired']]);
});

it('fires sensor conditions live and in a full recompute alike', async () => {
  await unit('fridge');
  await sensors.createSensor('fridge', { name: 'Door', type: 'customDigital', formula: 'io.door' });
  await sensors.createSensor('fridge', { name: 'Temp', type: 'custom', formula: 'io.temp' });
  const scope = { unitIds: ['fridge'], groupIds: [] };
  const door = await made({
    trigger: { kind: 'sensor', sensor: 'Door', test: 'on' },
    units: scope,
  });
  const warm = await made({
    trigger: { kind: 'sensor', sensor: 'Temp', test: 'between', above: 5, below: 8 },
    units: scope,
  });
  const jump = await made({
    trigger: { kind: 'sensor', sensor: 'Temp', test: 'changed', by: 3 },
    units: scope,
    edges: ['start'],
  });
  const temp = (s: number) => (s < 100 ? 2 : s < 200 ? 6 : s < 300 ? 10 : 2);
  const params = (s: number) => ({
    'io.door': s >= 50 && s < 120 ? 1 : 0,
    ...(s === 150 ? {} : { 'io.temp': temp(s) }),
  });
  /// Five fixes a batch, so each jump is the first fix of its batch and `prev` reaches back.
  const all = fixes('fridge', 0, 400, () => 0, params);
  for (let i = 0; i < all.length; i += 5) await send(all.slice(i, i + 5));

  const live = {
    door: await seen(door),
    warm: await seen(warm),
    jump: await seen(jump),
  };
  expect(live.door).toEqual([
    ['start', 50, 'fired'],
    ['end', 110, 'fired'],
  ]);
  /// A fix with no temperature reads nothing, and nothing does not hold.
  expect(live.warm).toEqual([
    ['start', 100, 'fired'],
    ['end', 140, 'fired'],
    ['start', 160, 'fired'],
    ['end', 190, 'fired'],
  ]);
  /// 2 to 6, 6 to 10 and 10 to 2; the fix with none in between changes nothing.
  expect(live.jump.map(([edge, s]) => [edge, s])).toEqual([
    ['start', 100],
    ['start', 200],
    ['start', 300],
  ]);

  await db.delete(alertFiring);
  await replayAll('fridge');
  expect({ door: await seen(door), warm: await seen(warm), jump: await seen(jump) }).toEqual(live);
});

it('fires a sensor alert for a camera with no fix whose local clock runs ahead', async () => {
  await unit('clockless');
  await alarmSensor('clockless');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['clockless'], groupIds: [] },
    edges: ['start'],
  });
  const reports = fixes(
    'clockless',
    0,
    20,
    () => 0,
    () => ({ 'io.alarm': 1 }),
  ).map((p) => ({
    ...p,
    timestamp: new Date(Date.parse(p.timestamp) + 3 * 3_600 * S).toISOString(),
    kind: 'live' as const,
    params: { ...p.params, 'position.valid': false },
  }));
  vi.setSystemTime(at(25));
  await ingestBatch({ gateway: 't', sentAt: at(25).toISOString(), positions: reports });
  const live = await seen(id);
  expect(live).toEqual([['start', 0, 'fired']]);

  await db.delete(alertFiring);
  await replayAll('clockless');
  expect(await seen(id)).toEqual(live);
});

it('never fires on a unit outside the alert, and reads a group as its members now', async () => {
  await unit('inside');
  await unit('outside');
  await unit('joiner');
  await db.insert(unitGroup).values({ id: 'grp', name: 'Group' });
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['inside'], groupIds: ['grp'] },
    edges: ['start'],
  });
  for (const ident of ['inside', 'outside', 'joiner']) await send(fixes(ident, 0, 50, () => 100));
  const units = async () => (await firings(id)).map((f) => f.vehicleId).sort();
  expect(await units()).toEqual(['inside']);

  await db.insert(unitGroupMember).values({ groupId: 'grp', unitId: 'joiner' });
  await send(fixes('joiner', 600, 650, () => 100));
  await send(fixes('outside', 600, 650, () => 100));
  expect(await units()).toEqual(['inside', 'joiner']);
});

it('takes an edit or a switch-off from the next batch, with no restart', async () => {
  await unit('edited');
  const scope = { unitIds: ['edited'], groupIds: [] };
  const trigger = { kind: 'speed', test: 'above', above: 90 } as const;
  const id = await made({ trigger, units: scope, edges: ['start'] });
  await send(fixes('edited', 0, 50, () => 80));
  expect(await seen(id)).toEqual([]);

  await made({ trigger: { ...trigger, above: 70 }, units: scope, edges: ['start'] }, id);
  await send(fixes('edited', 60, 100, () => 80));
  expect(await seen(id)).toEqual([['start', 60, 'fired']]);

  await made({ trigger, units: scope, edges: ['start'], enabled: false }, id);
  await send(fixes('edited', 110, 200, () => 40));
  await send(fixes('edited', 210, 300, () => 100));
  expect(await seen(id)).toEqual([['start', 60, 'fired']]);
});

it('cools a firing inside the cooldown and caps the unit day', async () => {
  await unit('busy');
  const scope = { unitIds: ['busy'], groupIds: [] };
  const trigger = { kind: 'speed', test: 'above', above: 90 } as const;
  const cooled = await made({
    trigger,
    units: scope,
    edges: ['start'],
    timing: { cooldownMin: 5 },
  });
  const capped = await made({ trigger, units: scope, edges: ['start'], timing: { capPerDay: 2 } });
  /// Episodes at 0, 120, 240 and 600 seconds.
  const fast = (s: number) => [0, 120, 240, 600].some((e) => s >= e && s < e + 30);
  await send(fixes('busy', 0, 700, (s) => (fast(s) ? 100 : 40)));
  expect((await seen(cooled)).map(([, s, status]) => [s, status])).toEqual([
    [0, 'fired'],
    [120, 'cooled'],
    [240, 'cooled'],
    [600, 'fired'],
  ]);
  expect((await seen(capped)).map(([, s, status]) => [s, status])).toEqual([
    [0, 'fired'],
    [120, 'fired'],
    [240, 'capped'],
    [600, 'capped'],
  ]);
  const [, second] = await firings(cooled);
  expect(await actionsOf(second?.id ?? '')).toEqual([]);
});

it('refuses on and off for a sensor that is not digital', async () => {
  await unit('gauge');
  await sensors.createSensor('gauge', { name: 'Level', type: 'custom', formula: 'io.level' });
  const body = (test: 'on' | 'above') => ({
    name: 'Level',
    level: 'low',
    actions: [TASK],
    trigger: { kind: 'sensor', sensor: 'Level', test, ...(test === 'above' ? { above: 1 } : {}) },
    units: { unitIds: ['gauge'], groupIds: [] },
  });
  expect(await saveAlert(body('on'), { id: null, name: 'Tester' })).toEqual({
    error: 'trigger: on and off read a digital sensor, and Level is not one',
  });
  expect(await saveAlert(body('above'), { id: null, name: 'Tester' })).toMatchObject({
    trigger: { sensor: 'Level' },
  });
});

it('fires the current episode of a batch and leaves its day-old one late', async () => {
  await unit('returning');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['returning'], groupIds: [] },
  });
  const DAY = 86_400;
  /// Yesterday's episode buffered on the card, then today's fixes in the same batch.
  await send([
    ...fixes('returning', 0, 100, (s) => (s <= 50 ? 100 : 40)),
    ...fixes('returning', DAY, DAY + 100, (s) => (s <= DAY + 50 ? 100 : 40)),
  ]);
  expect(await seen(id)).toEqual([
    ['start', 0, 'late'],
    ['end', 50, 'late'],
    ['start', DAY, 'fired'],
    ['end', DAY + 50, 'fired'],
  ]);
});

it('measures lateness from the fix that closed an end, not from the end itself', async () => {
  await unit('patient');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { ignoreUnderS: 3_600 },
    units: { unitIds: ['patient'], groupIds: [] },
    edges: ['end'],
  });
  /// The end is dated at 50 s and closed by the fix at 3 720 s, heard at once.
  await send([
    ...fixes('patient', 0, 50, () => 100),
    ...fixes('patient', 60, 3_720, () => 40, undefined, 60),
  ]);
  expect(await seen(id)).toEqual([['end', 50, 'fired']]);
});

it('follows a stop longer than the alert asks, past the five minutes a stop is kept for', async () => {
  await unit('parked');
  const id = await made({
    trigger: { kind: 'stopped' },
    timing: { forAtLeastS: 600 },
    units: { unitIds: ['parked'], groupIds: [] },
  });
  await send([
    ...fixes('parked', 0, 300, () => 50, undefined, 60),
    ...fixes('parked', 360, 1_200, () => 0, undefined, 60),
    ...fixes('parked', 1_260, 1_500, () => 50, undefined, 60),
  ]);
  expect(await seen(id)).toEqual([
    ['start', 360 + 660, 'fired'],
    ['end', 1_200, 'fired'],
  ]);
});

/// Episodes of 30 s at 100 km/h starting at these seconds, 40 km/h between.
const episodes = (ident: string, starts: number[], until: number) =>
  fixes(ident, 0, until, (s) => (starts.some((e) => s >= e && s < e + 30) ? 100 : 40));

it('fires only between activeFrom and activeTo', async () => {
  await unit('dated');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['dated'], groupIds: [] },
    edges: ['start'],
    activeFrom: at(100).toISOString(),
    activeTo: at(300).toISOString(),
  });
  await send(episodes('dated', [0, 200, 400], 500));
  expect(await seen(id)).toEqual([['start', 200, 'fired']]);
});

it('acts on the end only, and counts its cap by the ends', async () => {
  await unit('ends');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['ends'], groupIds: [] },
    edges: ['end'],
    timing: { capPerDay: 1 },
  });
  await send(episodes('ends', [0, 200], 300));
  expect(await seen(id)).toEqual([
    ['end', 20, 'fired'],
    ['end', 220, 'capped'],
  ]);
});

it('caps episodes, so the end of a capped start is capped too', async () => {
  await unit('both');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['both'], groupIds: [] },
    timing: { capPerDay: 1 },
  });
  await send(episodes('both', [0, 200], 300));
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 20, 'fired'],
    ['start', 200, 'capped'],
    ['end', 220, 'capped'],
  ]);
});

it('passes over moments before its condition last changed, not before a rename', async () => {
  await unit('history');
  const scope = { unitIds: ['history'], groupIds: [] };
  const trigger = { kind: 'speed', test: 'above', above: 90 } as const;
  const id = await made({ trigger, units: scope, edges: ['start'] });
  await send(episodes('history', [0], 100));
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);
  const body = { name: 'Renamed', level: 'high', actions: [TASK], trigger, units: scope };
  const edit = async (more: object) => {
    await saveAlert({ ...body, ...more }, { id: null, name: 'Tester' }, id);
    await db.delete(alertFiring);
    await replayAll('history');
  };
  await edit({ actions: [TASK, TASK] });
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);
  await edit({ trigger: { ...trigger, above: 80 } });
  expect(await seen(id)).toEqual([]);
});

it('drops the engine state of an alert switched off, and its episodes when deleted', async () => {
  await unit('dropped');
  const { calcState, interval } = await import('../../db/schema.js');
  const { deleteAlert } = await import('./index.js');
  const scope = { unitIds: ['dropped'], groupIds: [] };
  const trigger = { kind: 'speed', test: 'above', above: 90 } as const;
  const id = await made({ trigger, units: scope });
  /// One episode closed and one still open.
  await send(episodes('dropped', [0, 200], 210));
  const state = async () =>
    (
      await db
        .select()
        .from(calcState)
        .where(eq(calcState.name, `interval:alert-${id}`))
    ).length;
  const episodesOf = async () =>
    (
      await db
        .select()
        .from(interval)
        .where(eq(interval.type, `alert-${id}`))
    ).length;
  expect([await state(), await episodesOf()]).toEqual([1, 1]);
  await made({ trigger, units: scope, enabled: false }, id);
  expect([await state(), await episodesOf()]).toEqual([0, 1]);
  await deleteAlert(id);
  expect(await episodesOf()).toBe(0);
});

it('passes over the end of an episode whose start it passed over', async () => {
  await unit('halfway');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['halfway'], groupIds: [] },
    activeFrom: at(10).toISOString(),
  });
  await send(episodes('halfway', [0, 200], 300));
  expect(await seen(id)).toEqual([
    ['start', 200, 'fired'],
    ['end', 220, 'fired'],
  ]);
});

it('writes a video action due after its after-part and the margin, and a task due now', async () => {
  await unit('filmed');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['filmed'], groupIds: [] },
    edges: ['start'],
    actions: [
      TASK,
      { kind: 'video', channels: [1], beforeS: 10, afterS: 20, quality: 'sd', mode: 'now' },
      { kind: 'image', channels: [1] },
    ],
  });
  await send(fixes('filmed', 0, 100, () => 100));
  const [start] = await firings(id);
  const T = start?.at.getTime() ?? 0;
  const actions = (await actionsOf(start?.id ?? '')).sort((a, b) => a.index - b.index);
  expect(actions.map((a) => [a.kind, a.retryAt?.getTime() ?? null, a.tries])).toEqual([
    ['task', null, 0],
    ['video', T + 50 * S, 0],
    ['image', T + 30 * S, 0],
  ]);
});

it('fires live while a recompute waits to begin, and the recompute fires nothing twice', async () => {
  await unit('waits');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 30 },
    units: { unitIds: ['waits'], groupIds: [] },
  });
  /// As a zone saved or deleted asks for every unit it covers.
  await requestReplay('waits', new Date(0));
  await send(fixes('waits', 0, 200, (s) => (s <= 120 ? 100 : 50)));

  expect(await seen(id)).toEqual([
    ['start', 40, 'fired'],
    ['end', 120, 'fired'],
  ]);
  const actions = (await db.select().from(alertAction)).length;
  await replayAll('waits');
  expect(await seen(id)).toEqual([
    ['start', 40, 'fired'],
    ['end', 120, 'fired'],
  ]);
  expect((await db.select().from(alertAction)).length).toBe(actions);
});

it('fires a sensor alarm on a unit that never had a place, with no coordinates on its firings', async () => {
  await unit('never-placed');
  await alarmSensor('never-placed');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['never-placed'], groupIds: [] },
  });
  await send([
    placeless('never-placed', 0, { 'io.alarm': true }),
    placeless('never-placed', 10, { 'io.alarm': true }),
    placeless('never-placed', 20, { 'io.alarm': false }),
  ]);
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 10, 'fired'],
  ]);
  for (const firing of await firings(id)) {
    expect(firing.trigger).toMatchObject({ lat: null, lon: null });
  }
});

it('fires one episode across alternating fixes and placeless messages, leaving placed intervals alone', async () => {
  await unit('alt');
  await unit('plain');
  await alarmSensor('alt');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['alt'], groupIds: [] },
  });
  const alarm = (second: number) => ({ 'io.alarm': second >= 120 && second < 300 });
  const all: IngestPosition[] = [
    ...fixes(
      'plain',
      0,
      600,
      () => 50,
      () => ({}),
      60,
    ),
    ...fixes(
      'plain',
      660,
      1200,
      () => 0,
      () => ({}),
      60,
    ),
  ];
  for (let second = 0; second <= 1200; second += 30) {
    const isFix = second % 60 === 0;
    if (isFix)
      all.push(
        ...fixes(
          'alt',
          second,
          second,
          () => (second <= 600 ? 50 : 0),
          () => alarm(second),
          60,
        ),
      );
    else all.push(placeless('alt', second, alarm(second)));
  }
  await send(all);
  expect(await seen(id)).toEqual([
    ['start', 120, 'fired'],
    ['end', 270, 'fired'],
  ]);
  const rows = await db.select().from(interval);
  const shape = (vehicleId: string) =>
    rows
      .filter((row) => row.vehicleId === vehicleId && !row.type.startsWith('alert-'))
      .map((row) => ({
        type: row.type,
        severity: row.severity,
        begin: row.begin.toISOString(),
        end: row.end.toISOString(),
        partitionKey: row.partitionKey,
        metrics: row.metrics,
      }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  expect(shape('alt').length).toBeGreaterThan(0);
  expect(shape('alt')).toEqual(shape('plain'));
});

it('ends a trip in a silence between fixes while placeless messages keep a sensor episode on', async () => {
  await unit('quiet-sensor', { gapMinutes: 6, leastKm: 0 });
  await alarmSensor('quiet-sensor');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['quiet-sensor'], groupIds: [] },
  });
  await send(
    fixes(
      'quiet-sensor',
      0,
      180,
      () => 50,
      () => ({ 'io.alarm': false }),
      10,
    ),
  );
  const bridge: IngestPosition[] = [];
  for (let second = 210; second <= 570; second += 30)
    bridge.push(placeless('quiet-sensor', second, { 'io.alarm': true, 'jt808.status': true }));
  await send(bridge);
  await send(
    fixes(
      'quiet-sensor',
      600,
      600,
      () => 0,
      () => ({ 'io.alarm': true, 'jt808.status': false }),
      10,
    ),
  );
  await send([placeless('quiet-sensor', 630, { 'io.alarm': false })]);
  expect(await seen(id)).toEqual([
    ['start', 210, 'fired'],
    ['end', 600, 'fired'],
  ]);
  const trips = (await db.select().from(interval).where(eq(interval.vehicleId, 'quiet-sensor')))
    .filter((row) => row.type === 'trip')
    .map((row) => [row.begin.getTime(), row.end.getTime()]);
  expect(trips).toEqual([[at(0).getTime(), at(180).getTime()]]);
});

it('recomputes a late placeless batch once, so its start and end are written once', async () => {
  await unit('late-heard');
  await alarmSensor('late-heard');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['late-heard'], groupIds: [] },
  });
  await send([
    placeless('late-heard', 100, { 'io.alarm': false }),
    placeless('late-heard', 110, { 'io.alarm': false }),
  ]);
  await send(
    [
      placeless('late-heard', 0, { 'io.alarm': true }),
      placeless('late-heard', 10, { 'io.alarm': true }),
      placeless('late-heard', 50, { 'io.alarm': false }),
    ],
    100_000,
  );
  expect(await firings(id)).toEqual([]);
  await runSweeps(at(180));
  expect((await pendingReplays(['late-heard'])).has('late-heard')).toBe(false);
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 10, 'fired'],
  ]);
  expect((await firings(id)).map((f) => f.edge).sort()).toEqual(['end', 'start']);
});

it('recomputes a mixed heard history in small chunks with the same firings and no row left', async () => {
  await unit('mixed');
  await alarmSensor('mixed');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['mixed'], groupIds: [] },
  });
  const alarm = (second: number) => ({
    'io.alarm': (second >= 60 && second < 180) || (second >= 360 && second < 480),
  });
  const all: IngestPosition[] = [];
  for (let second = 0; second <= 600; second += 30) {
    if (second % 60 === 0)
      all.push(
        ...fixes(
          'mixed',
          second,
          second,
          () => (second <= 300 ? 50 : 0),
          () => alarm(second),
          60,
        ),
      );
    else all.push(placeless('mixed', second, alarm(second)));
  }
  await send(all);
  const live = await seen(id);
  expect(live.length).toBeGreaterThan(2);
  const chunk = limits.units.replayChunk;
  try {
    (limits.units as { replayChunk: number }).replayChunk = 3;
    await requestReplay('mixed', new Date(0));
    for (let turns = 0; turns < 500 && (await pendingReplays(['mixed'])).has('mixed'); turns += 1)
      await runReplays(at(900));
    expect((await pendingReplays(['mixed'])).has('mixed')).toBe(false);
  } finally {
    (limits.units as { replayChunk: number }).replayChunk = chunk;
  }
  expect(await seen(id)).toEqual(live);
  expect((await firings(id)).length).toBe(live.length);
});

it('finishes a recompute that has a held jump followed by a long placeless tail', async () => {
  await unit('held-tail');
  await alarmSensor('held-tail');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['held-tail'], groupIds: [] },
  });
  const tail: IngestPosition[] = [];
  for (let second = 120; second <= 360; second += 10)
    tail.push(placeless('held-tail', second, { 'io.alarm': second >= 150 && second < 330 }));
  await send([
    ...fixes(
      'held-tail',
      0,
      60,
      () => 50,
      () => ({ 'io.alarm': false }),
      30,
    ),
    {
      ...placeless('held-tail', 90),
      'position.latitude': 61.5,
      'position.longitude': 18.06,
      'position.speed': 50,
    },
    ...tail,
  ]);
  const live = await seen(id);
  expect(live.length).toBeGreaterThan(0);
  const chunk = limits.units.replayChunk;
  try {
    (limits.units as { replayChunk: number }).replayChunk = 2;
    await requestReplay('held-tail', new Date(0));
    let turns = 0;
    while ((await pendingReplays(['held-tail'])).has('held-tail') && turns < 500) {
      await runReplays(at(900));
      turns += 1;
    }
  } finally {
    (limits.units as { replayChunk: number }).replayChunk = chunk;
  }
  expect((await pendingReplays(['held-tail'])).has('held-tail')).toBe(false);
  expect(await seen(id)).toEqual(live);
});

it('acts on a late alarm between the last fix and the last message while a recompute waits', async () => {
  await unit('between');
  await alarmSensor('between');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['between'], groupIds: [] },
  });
  const quiet = { 'io.alarm': false };
  await send(
    fixes(
      'between',
      0,
      100,
      () => 50,
      () => quiet,
    ),
  );
  await send([placeless('between', 55, quiet)]);
  await send(
    fixes(
      'between',
      110,
      110,
      () => 50,
      () => quiet,
    ),
  );
  await send([placeless('between', 200, quiet)]);
  await send([
    placeless('between', 150, { 'io.alarm': true }),
    placeless('between', 155, { 'io.alarm': true }),
    placeless('between', 160, quiet),
  ]);
  expect(await firings(id)).toEqual([]);
  await runSweeps(at(260));
  expect(await seen(id)).toEqual([
    ['start', 150, 'fired'],
    ['end', 155, 'fired'],
  ]);
});

it('fires nothing twice when a placeless batch is redelivered', async () => {
  await unit('redelivered');
  await alarmSensor('redelivered');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['redelivered'], groupIds: [] },
  });
  const batch = [
    placeless('redelivered', 0, { 'io.alarm': true }),
    placeless('redelivered', 10, { 'io.alarm': true }),
    placeless('redelivered', 20, { 'io.alarm': false }),
  ];
  await send(batch);
  const once = await seen(id);
  await send(batch);
  expect(await seen(id)).toEqual(once);
  expect(once).toEqual([
    ['start', 0, 'fired'],
    ['end', 10, 'fired'],
  ]);
});

it('keeps a zoned sensor, a speed alert and a trip alert away from placeless messages', async () => {
  await unit('zoned');
  await alarmSensor('zoned');
  await db.insert(zone).values({
    id: 'zoned-depot',
    name: 'Zoned Depot',
    kind: 'circle',
    centerLat: 59.33,
    centerLon: 18.06,
    radiusM: 200,
    colour: '#336699',
  });
  const scope = { unitIds: ['zoned'], groupIds: [] };
  const zoned = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    filters: [{ kind: 'zone', zoneIds: ['zoned-depot'], groupIds: [], inside: true }],
    units: scope,
  });
  const speed = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: scope,
  });
  const trip = await made({ trigger: { kind: 'trip' }, units: scope });
  await send(
    Array.from({ length: 6 }, (_, i) =>
      placeless('zoned', i * 10, {
        'io.alarm': true,
        'position.speed': 100,
        'jt808.status': true,
      }),
    ),
  );
  for (const id of [zoned, speed, trip]) expect(await firings(id)).toEqual([]);
});

it('ignores a message dated in 2080 live and still fires later alerts', async () => {
  await unit('future-skip');
  await alarmSensor('future-skip');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['future-skip'], groupIds: [] },
  });
  vi.setSystemTime(at(0).getTime() + 5_000);
  await ingestBatch({
    gateway: 't',
    sentAt: new Date().toISOString(),
    positions: [
      {
        ...placeless('future-skip', 0, { 'io.alarm': true }),
        timestamp: '2080-01-01T00:00:00.000Z',
        receivedAt: '2080-01-01T00:00:00.000Z',
      },
    ],
  });
  expect(await firings(id)).toEqual([]);
  vi.setSystemTime(at(300).getTime() + 5_000);
  await ingestBatch({
    gateway: 't',
    sentAt: new Date().toISOString(),
    positions: [
      placeless('future-skip', 300, { 'io.alarm': true }),
      placeless('future-skip', 310, { 'io.alarm': true }),
    ],
  });
  expect(await seen(id)).toEqual([['start', 300, 'fired']]);
});

it('finishes a REPLAY row in the old shape without error', async () => {
  await unit('old-row');
  await alarmSensor('old-row');
  await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['old-row'], groupIds: [] },
  });
  await send([
    placeless('old-row', 0, { 'io.alarm': true }),
    placeless('old-row', 30, { 'io.alarm': false }),
  ]);
  await db.delete(calcState).where(eq(calcState.name, 'replay'));
  await db.insert(calcState).values({
    deviceKey: 'old-row',
    name: 'replay',
    state: {
      from: new Date(0).toISOString(),
      ask: 'old-ask',
      next: at(0).toISOString(),
      after: false,
      prior: null,
      reached: at(30).toISOString(),
      failures: 1,
      began: at(0).toISOString(),
      live: at(0).toISOString(),
      liveFrom: at(0).toISOString(),
    },
  });
  let turns = 0;
  while ((await pendingReplays(['old-row'])).has('old-row') && turns < 50) {
    await runReplays(at(100));
    turns += 1;
  }
  expect((await pendingReplays(['old-row'])).has('old-row')).toBe(false);
});

/// Stores the messages as an upload that arrived at `now` and recomputes the unit from the start.
async function uploadAndRecompute(ident: string, positions: IngestPosition[], now: Date) {
  vi.setSystemTime(now);
  await apply({
    gateway: 't',
    sentAt: now.toISOString(),
    positions: positions.map((p) => ({ ...p, receivedAt: now.toISOString() })),
  });
  await requestReplay(ident, new Date(0));
  for (let n = 0; n < 30 && (await pendingReplays([ident])).has(ident); n += 1)
    await runReplays(now);
}

it('records both edges of a three-day-old upload late for speed, sensor and trip alerts', async () => {
  const DAY = 86_400;
  const now = at(3 * DAY + 200);
  await unit('old-upload');
  await alarmSensor('old-upload');
  const scope = { unitIds: ['old-upload'], groupIds: [] };
  const ids = [
    await made({ trigger: { kind: 'speed', test: 'above', above: 90 }, units: scope }),
    await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' }, units: scope }),
    await made({ trigger: { kind: 'trip' }, units: scope }),
  ];
  vi.setSystemTime(now);
  await runSweeps(now);
  await uploadAndRecompute(
    'old-upload',
    fixes(
      'old-upload',
      0,
      300,
      () => 100,
      () => ({ 'io.alarm': true }),
    ),
    now,
  );
  vi.setSystemTime(now);
  await runSweeps(now);
  for (const id of ids) {
    const rows = await firings(id);
    expect(rows.map((f) => [f.edge, f.status])).toEqual([
      ['start', 'late'],
      ['end', 'late'],
    ]);
    for (const row of rows) expect(await actionsOf(row.id)).toEqual([]);
  }
});

it('fires the end of a unit that goes silent now, also with a recompute just before', async () => {
  for (const recomputeDuringSweep of [false, true]) {
    const id = recomputeDuringSweep ? 'silent-during' : 'silent-before';
    await unit(id);
    const alertId = await made({
      trigger: { kind: 'speed', test: 'above', above: 90 },
      units: { unitIds: [id], groupIds: [] },
    });
    await send(fixes(id, 0, 100, () => 100));
    await requestReplay(id, new Date(0));
    if (!recomputeDuringSweep) {
      await runReplays(new Date());
      vi.setSystemTime(at(1_300));
    } else {
      vi.setSystemTime(at(1_300));
    }
    await runSweeps(at(1_300));
    expect(await seen(alertId)).toEqual([
      ['start', 0, 'fired'],
      ['end', 100, 'fired'],
    ]);
    const rows = await firings(alertId);
    expect(await actionsOf(rows[1]?.id ?? '')).toHaveLength(1);
  }
});

it('fires the end today of a late start that pulled nothing', async () => {
  await unit('late-end');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 0, ignoreUnderS: 0 },
    units: { unitIds: ['late-end'], groupIds: [] },
    edges: ['start', 'end'],
  });
  const now = at(2 * 3_600);
  await uploadAndRecompute(
    'late-end',
    fixes('late-end', 0, 5_400, () => 100, undefined, 600),
    now,
  );
  vi.setSystemTime(now);
  await runSweeps(now);
  expect(await seen(id)).toEqual([
    ['start', 0, 'late'],
    ['end', 5_400, 'fired'],
  ]);
  const rows = await firings(id);
  expect(await actionsOf(rows[0]?.id ?? '')).toEqual([]);
  expect(await actionsOf(rows[1]?.id ?? '')).toHaveLength(1);
});

it('keeps the end today of a late start that pulled video', async () => {
  await unit('pulled-end');
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 10,
    afterS: 20,
    quality: 'sd',
    mode: 'now',
  };
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    timing: { forAtLeastS: 0, ignoreUnderS: 0 },
    units: { unitIds: ['pulled-end'], groupIds: [] },
    edges: ['start', 'end'],
    actions: [TASK, video],
  });
  const now = at(2 * 3_600);
  await uploadAndRecompute(
    'pulled-end',
    fixes('pulled-end', 0, 5_400, () => 100, undefined, 600),
    now,
  );
  vi.setSystemTime(now);
  await runSweeps(now);
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'late'],
    ['end', 5_400, 'fired'],
  ]);
  expect((await actionsOf(rows[0]?.id ?? '')).map((a) => a.kind)).toEqual(['video']);
  expect((await actionsOf(rows[1]?.id ?? '')).map((a) => a.kind)).toEqual(['task', 'video']);
});

it('does not notify an end-only alert of an old upload but notifies a real silence', async () => {
  const DAY = 86_400;
  const now = at(3 * DAY + 200);
  await unit('end-old');
  const oldAlert = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['end-old'], groupIds: [] },
    edges: ['end'],
  });
  vi.setSystemTime(now);
  await runSweeps(now);
  await uploadAndRecompute(
    'end-old',
    fixes('end-old', 0, 100, () => 100),
    now,
  );
  vi.setSystemTime(now);
  await runSweeps(now);
  expect(await seen(oldAlert)).toEqual([['end', 100, 'late']]);
  const oldRows = await firings(oldAlert);
  expect(await actionsOf(oldRows[0]?.id ?? '')).toEqual([]);

  await unit('end-now');
  const nowAlert = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['end-now'], groupIds: [] },
    edges: ['end'],
  });
  await send(fixes('end-now', 0, 100, () => 100));
  vi.setSystemTime(at(1_300));
  await runSweeps(at(1_300));
  expect(await seen(nowAlert)).toEqual([['end', 100, 'fired']]);
  const [nowRow] = await firings(nowAlert);
  expect(await actionsOf(nowRow?.id ?? '')).toHaveLength(1);
});

it('fires the swept end of a 90-minute gap, while its three-day-old upload stays late', async () => {
  const gapped = async (id: string) => {
    await unit(id, { gapMinutes: 90 });
    await alarmSensor(id);
    const scope = { unitIds: [id], groupIds: [] };
    return [
      await made({ trigger: { kind: 'speed', test: 'above', above: 90 }, units: scope }),
      await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' }, units: scope }),
    ];
  };
  const live = await gapped('gap-live');
  await send(
    fixes(
      'gap-live',
      0,
      100,
      () => 100,
      () => ({ 'io.alarm': true }),
    ),
  );
  vi.setSystemTime(at(5_505));
  await runSweeps(at(5_505));
  for (const id of live) {
    const rows = await firings(id);
    expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
      ['start', 0, 'fired'],
      ['end', 100, 'fired'],
    ]);
    expect(await actionsOf(rows[1]?.id ?? '')).toHaveLength(1);
  }

  const DAY = 86_400;
  const now = at(3 * DAY + 200);
  const old = await gapped('gap-old');
  await uploadAndRecompute(
    'gap-old',
    fixes(
      'gap-old',
      0,
      300,
      () => 100,
      () => ({ 'io.alarm': true }),
    ),
    now,
  );
  vi.setSystemTime(now);
  await runSweeps(now);
  for (const id of old) {
    const rows = await firings(id);
    expect(rows.map((f) => [f.edge, f.status])).toEqual([
      ['start', 'late'],
      ['end', 'late'],
    ]);
    for (const row of rows) expect(await actionsOf(row.id)).toEqual([]);
  }
});

it('records an end swept after a three-hour outage late', async () => {
  await unit('down-three');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['down-three'], groupIds: [] },
  });
  await send(fixes('down-three', 0, 100, () => 100));
  await runSweeps(at(105));
  const now = at(105 + 3 * 3_600);
  vi.setSystemTime(now);
  await runSweeps(now);
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 100, 'late'],
  ]);
});

it('finds a connection end closed by a sweep no later than the last sweep', async () => {
  await unit('link');
  const id = await made({
    trigger: { kind: 'connection' },
    units: { unitIds: ['link'], groupIds: [] },
    edges: ['end'],
  });
  await send(fixes('link', 0, 0, () => 0));
  await runSweeps(at(60));
  await runSweeps(at(11_300));
  await sendLate(
    fixes('link', 7_200, 7_200, () => 0),
    at(11_400),
  );
  vi.setSystemTime(at(11_400));
  await runSweeps(at(11_400));
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['end', 7_200, 'fired'],
  ]);
  expect(await actionsOf(rows[0]?.id ?? '')).toHaveLength(1);
});

/// Closed by the sweep at the sum of the unit's gap and what the alert ignores.
const SUMS = [
  { gapMinutes: 90, ignoreUnderS: 5_400, closesAt: 11_100 },
  { gapMinutes: 60, ignoreUnderS: 3_600, closesAt: 7_500 },
  { gapMinutes: 70, ignoreUnderS: 3_600, closesAt: 8_100 },
  { gapMinutes: 15, ignoreUnderS: 5_400, closesAt: 6_600 },
  { gapMinutes: 90, ignoreUnderS: 0, closesAt: 5_700 },
];

it('fires swept ends after the sum of the gap and ignore-under', async () => {
  const live = [];
  for (const row of SUMS) {
    const id = `sum-live-${row.gapMinutes}-${row.ignoreUnderS}`;
    await unit(id, { gapMinutes: row.gapMinutes });
    const alertId = await made({
      trigger: { kind: 'speed', test: 'above', above: 90 },
      timing: { ignoreUnderS: row.ignoreUnderS },
      units: { unitIds: [id], groupIds: [] },
    });
    live.push({ row, id, alertId });
  }
  for (const { id } of live) await send(fixes(id, 0, 100, () => 100));
  const closed = new Map<string, number>();
  for (let second = 300; second <= 11_100 && closed.size < live.length; second += 300) {
    vi.setSystemTime(at(second));
    await runSweeps(at(second));
    for (const { alertId } of live) {
      if (closed.has(alertId)) continue;
      const end = (await firings(alertId)).find((f) => f.edge === 'end');
      if (end) closed.set(alertId, second);
    }
  }
  for (const { row, alertId } of live) {
    const label = `${row.gapMinutes} min, ${row.ignoreUnderS} s`;
    expect(closed.get(alertId), label).toBe(row.closesAt);
    const found = await firings(alertId);
    expect(
      found.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]),
      label,
    ).toEqual([
      ['start', 0, 'fired'],
      ['end', 100, 'fired'],
    ]);
    expect(await actionsOf(found[1]?.id ?? '')).toHaveLength(1);
  }
});

it('keeps the swept end of an old upload late, whatever the gap and ignore-under', async () => {
  const DAY = 86_400;
  const now = at(3 * DAY + 200);
  const old = [];
  for (const row of SUMS) {
    const id = `sum-old-${row.gapMinutes}-${row.ignoreUnderS}`;
    await unit(id, { gapMinutes: row.gapMinutes });
    const alertId = await made({
      trigger: { kind: 'speed', test: 'above', above: 90 },
      timing: { ignoreUnderS: row.ignoreUnderS },
      units: { unitIds: [id], groupIds: [] },
    });
    old.push({ row, id, alertId });
    await uploadAndRecompute(
      id,
      fixes(id, 0, 300, () => 100),
      now,
    );
  }
  vi.setSystemTime(now);
  await runSweeps(now);
  for (const { row, alertId } of old) {
    const found = await firings(alertId);
    expect(
      found.map((f) => [f.edge, f.status]),
      `${row.gapMinutes} min, ${row.ignoreUnderS} s`,
    ).toEqual([
      ['start', 'late'],
      ['end', 'late'],
    ]);
    for (const rowSeen of found) expect(await actionsOf(rowSeen.id)).toEqual([]);
  }
});

it.each([
  {
    gapMinutes: 15,
    ignoreUnderS: 300,
    placed: false,
    label: 'silence shorter than gap, placeless',
  },
  {
    gapMinutes: 15,
    ignoreUnderS: 300,
    placed: true,
    label: 'silence shorter than gap, with a place',
  },
  {
    gapMinutes: 5,
    ignoreUnderS: 1_800,
    placed: false,
    label: 'silence longer than gap, placeless',
  },
  {
    gapMinutes: 5,
    ignoreUnderS: 1_800,
    placed: true,
    label: 'silence longer than gap, with a place',
  },
])(
  'records a swept sensor end late at its own silence: $label',
  async ({ gapMinutes, ignoreUnderS, placed }) => {
    const id = `sensor-silence-${gapMinutes}-${ignoreUnderS}-${placed}`;
    await unit(id, { gapMinutes });
    await alarmSensor(id);
    const alertId = await made({
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      timing: { ignoreUnderS },
      units: { unitIds: [id], groupIds: [] },
    });
    const positions = placed
      ? fixes(
          id,
          0,
          100,
          () => 50,
          () => ({ 'io.alarm': true }),
          100,
        )
      : [placeless(id, 0, { 'io.alarm': true }), placeless(id, 100, { 'io.alarm': true })];
    await send(positions);
    await runSweeps(at(105));
    const silence = Math.max(gapMinutes * 60, ignoreUnderS);
    const now = at(100 + silence + limits.firings.latest / S + 1);
    vi.setSystemTime(now);
    await runSweeps(now);
    expect(await seen(alertId)).toEqual([
      ['start', 0, 'fired'],
      ['end', 100, 'late'],
    ]);
    const end = (await firings(alertId)).find((one) => one.edge === 'end');
    expect(await actionsOf(end?.id ?? '')).toEqual([]);
  },
);

it.each([false, true])(
  'recognises a swept sensor end at its own shorter-than-gap silence, placed: %s',
  async (placed) => {
    const id = `sensor-short-${placed}`;
    await unit(id, { gapMinutes: 15 });
    await alarmSensor(id);
    const alertId = await made({
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      timing: { ignoreUnderS: 300 },
      units: { unitIds: [id], groupIds: [] },
    });
    await send(
      placed
        ? fixes(
            id,
            0,
            100,
            () => 50,
            () => ({ 'io.alarm': true }),
            100,
          )
        : [placeless(id, 0, { 'io.alarm': true }), placeless(id, 100, { 'io.alarm': true })],
    );
    await runSweeps(at(105));
    const now = at(100 + 300 + limits.firings.latest / S + 1);
    vi.setSystemTime(now);
    await runSweeps(now);
    expect(await seen(alertId)).toEqual([
      ['start', 0, 'fired'],
      ['end', 100, 'fired'],
    ]);
    const end = (await firings(alertId)).find((one) => one.edge === 'end');
    expect(await actionsOf(end?.id ?? '')).toHaveLength(1);
  },
);

it('fires a real sensor end delayed by a pending recompute for over an hour', async () => {
  await unit('sensor-pending');
  await alarmSensor('sensor-pending');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['sensor-pending'], groupIds: [] },
  });
  await send(
    Array.from({ length: 21 }, (_, i) => placeless('sensor-pending', i * 10, { 'io.alarm': true })),
  );
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);
  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  try {
    units.replayChunk = 1;
    units.replayChunksPerSweep = 1;
    await requestReplay('sensor-pending', new Date(0));
    for (let second = 300; second <= 9_000; second += 300) {
      if (!(await pendingReplays(['sensor-pending'])).has('sensor-pending')) break;
      vi.setSystemTime(at(second));
      await runSweeps(at(second));
    }
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  expect((await pendingReplays(['sensor-pending'])).has('sensor-pending')).toBe(false);
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 200, 'fired'],
  ]);
  const end = (await firings(id)).find((one) => one.edge === 'end');
  expect(await actionsOf(end?.id ?? '')).toHaveLength(1);
});

it('does not send a sensor end again when an upload moves its episode beginning back', async () => {
  await unit('sensor-twice');
  await alarmSensor('sensor-twice');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['sensor-twice'], groupIds: [] },
  });
  await send(
    [0, 100, 300].map((second) => placeless('sensor-twice', second, { 'io.alarm': true })),
  );
  vi.setSystemTime(at(1_300));
  await runSweeps(at(1_300));
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 300, 'fired'],
  ]);

  const now = at(3 * 86_400 + 200);
  vi.setSystemTime(at(3 * 86_400 - 100));
  await runSweeps(at(3 * 86_400 - 100));
  await uploadAndRecompute(
    'sensor-twice',
    [-100, -10].map((second) => placeless('sensor-twice', second, { 'io.alarm': true })),
    now,
  );
  vi.setSystemTime(now);
  await runSweeps(now);

  const rows = await firings(id);
  const starts = rows
    .filter((one) => one.edge === 'start')
    .map((one) => [(one.at.getTime() - START) / S, one.status])
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  expect(starts).toEqual([
    [-100, 'late'],
    [0, 'fired'],
  ]);
  const ends = rows.filter((one) => one.edge === 'end');
  expect(ends.map((one) => [one.status, (one.at.getTime() - START) / S]).sort()).toEqual([
    ['fired', 300],
    ['late', 300],
  ]);
  for (const end of ends) {
    expect(await actionsOf(end.id)).toHaveLength(end.status === 'fired' ? 1 : 0);
  }
});

it('fires the end now of an episode that began out of coverage with a late start', async () => {
  await unit('offline-return', { gapMinutes: 180 });
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['offline-return'], groupIds: [] },
  });
  const uploadedAt = at(2 * 3_600);
  await uploadAndRecompute(
    'offline-return',
    [
      ...fixes('offline-return', 0, 50, () => 100),
      ...fixes('offline-return', 7_200, 7_200, () => 100),
    ],
    uploadedAt,
  );
  expect(await seen(id)).toEqual([['start', 0, 'late']]);
  await send(fixes('offline-return', 7_210, 7_210, () => 40));
  const found = await firings(id);
  expect(found.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'late'],
    ['end', 7_200, 'fired'],
  ]);
  expect(await actionsOf(found[0]?.id ?? '')).toEqual([]);
  expect(await actionsOf(found[1]?.id ?? '')).toHaveLength(1);
});

it('fires a connection end after an outage that recorded its start late', async () => {
  await unit('conn-outage');
  const id = await made({
    trigger: { kind: 'connection' },
    units: { unitIds: ['conn-outage'], groupIds: [] },
  });
  await send(fixes('conn-outage', 0, 50, () => 0));
  await runSweeps(at(60));
  await runSweeps(at(10_860));
  await sendLate(
    fixes('conn-outage', 11_160, 11_160, () => 0),
    at(11_160),
  );
  vi.setSystemTime(at(11_165));
  await runSweeps(at(11_165));
  const found = await firings(id);
  expect(found.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 50, 'late'],
    ['end', 11_160, 'fired'],
  ]);
  expect(await actionsOf(found[0]?.id ?? '')).toEqual([]);
  expect(await actionsOf(found[1]?.id ?? '')).toHaveLength(1);
});

it('fires the end after a recompute writes a second late start', async () => {
  for (const ending of ['silence', 'message']) {
    const unitId = `second-start-${ending}`;
    await unit(unitId);
    const id = await made({
      trigger: { kind: 'speed', test: 'above', above: 90 },
      timing: { forAtLeastS: 30 },
      units: { unitIds: [unitId], groupIds: [] },
    });
    await send(fixes(unitId, 0, 60, () => 100));
    expect(await seen(id)).toEqual([['start', 40, 'fired']]);
    await sendLate(
      fixes(unitId, 5, 5, () => 40),
      at(70),
    );
    await send(fixes(unitId, 70, 100, () => 100));
    while ((await pendingReplays([unitId])).has(unitId)) await runReplays(new Date());
    if (ending === 'silence') {
      vi.setSystemTime(at(1_300));
      await runSweeps(at(1_300));
    } else {
      await send(fixes(unitId, 110, 110, () => 40));
    }
    const found = await firings(id);
    expect(
      found.filter((f) => f.edge === 'start').map((f) => [(f.at.getTime() - START) / S, f.status]),
      ending,
    ).toEqual([
      [40, 'fired'],
      [50, 'late'],
    ]);
    const ends = found.filter((f) => f.edge === 'end');
    expect(
      ends.map((f) => [f.status]),
      ending,
    ).toEqual([['fired']]);
    expect(await actionsOf(ends[0]?.id ?? '')).toHaveLength(1);
  }
});

it('fires a real end delayed by a pending recompute for over an hour', async () => {
  await unit('pending-silence');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['pending-silence'], groupIds: [] },
  });
  await send(fixes('pending-silence', 0, 200, () => 100));
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);
  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  try {
    units.replayChunk = 1;
    units.replayChunksPerSweep = 1;
    await requestReplay('pending-silence', new Date(0));
    for (let second = 300; second <= 9_000; second += 300) {
      if (!(await pendingReplays(['pending-silence'])).has('pending-silence')) break;
      vi.setSystemTime(at(second));
      await runSweeps(at(second));
    }
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  expect((await pendingReplays(['pending-silence'])).has('pending-silence')).toBe(false);
  const found = await firings(id);
  expect(found.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'fired'],
    ['end', 200, 'fired'],
  ]);
  expect(await actionsOf(found[1]?.id ?? '')).toHaveLength(1);
});

/// Stores a speed episode whose last fix is at 10 s, so a sweep can close it at 910 s, then asks
/// for a single-message-chunk replay at `asked` s and runs sweeps from `firstSweep` until it finishes.
/// `priorSweep` records a successful sweep before the replay; skipped sweep times between it and
/// `firstSweep` stand for runs that failed or never happened.
async function replayHeldSweptEnd(
  id: string,
  asked: number,
  firstSweep: number,
  priorSweep?: number,
  skipped: number[] = [],
  atSweep?: (second: number, id: string) => Promise<void>,
) {
  await unit(id);
  const id_ = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: [id], groupIds: [] },
  });
  await send(fixes(id, -5, 10, () => 100, undefined, 1));
  if (priorSweep !== undefined) {
    vi.setSystemTime(at(priorSweep));
    await runSweeps(at(priorSweep));
  }
  vi.setSystemTime(at(asked));
  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  let finished = 0;
  try {
    units.replayChunk = 1;
    units.replayChunksPerSweep = 1;
    await requestReplay(id, new Date(0));
    for (let second = firstSweep; second <= firstSweep + 100 * 300; second += 300) {
      if (skipped.includes(second)) continue;
      vi.setSystemTime(at(second));
      await runSweeps(at(second));
      await atSweep?.(second, id);
      if (!(await pendingReplays([id])).has(id)) {
        finished = second;
        break;
      }
    }
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  expect((await pendingReplays([id])).has(id)).toBe(false);
  return { alertId: id_, finished };
}

it.each([905, 1000])(
  'fires an end at 910 s held back by a recompute asked at %i s before the 1200 s sweep',
  async (asked) => {
    const { alertId, finished } = await replayHeldSweptEnd(`end-replay-${asked}`, asked, 1_200);
    expect(finished).toBe(6_000);
    const rows = await firings(alertId);
    expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
      ['start', -5, 'fired'],
      ['end', 10, 'fired'],
    ]);
    expect(await actionsOf(rows[1]?.id ?? '')).toHaveLength(1);
  },
);

it.each([1000, 1300, 1600])(
  'fires an end at 910 s held back when only the 900 s sweep ran before a replay asked at %i s',
  async (asked) => {
    const { alertId, finished } = await replayHeldSweptEnd(
      `end-replay-missed-${asked}`,
      asked,
      1_800,
      900,
    );
    expect(finished).toBe(6_600);
    const rows = await firings(alertId);
    expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
      ['start', -5, 'fired'],
      ['end', 10, 'fired'],
    ]);
    expect(await actionsOf(rows[1]?.id ?? '')).toHaveLength(1);
  },
);

it('fires an end at 910 s held back when the 1500 s sweep resumes after the 1200 s sweep failed', async () => {
  const { alertId, finished } = await replayHeldSweptEnd(
    'end-replay-one-missed',
    1_300,
    1_500,
    900,
  );
  expect(finished).toBe(6_300);
  const rows = await firings(alertId);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', -5, 'fired'],
    ['end', 10, 'fired'],
  ]);
  expect(await actionsOf(rows[1]?.id ?? '')).toHaveLength(1);
});

it.each([1_499_999, 1_500_000])(
  'fires an end at 910 s after a failed 1200 s sweep when the resumed sweep is at %i ms',
  async (ms) => {
    const { alertId } = await replayHeldSweptEnd(`end-replay-jitter-${ms}`, 1_300, ms / 1_000, 900);
    const rows = await firings(alertId);
    expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
      ['start', -5, 'fired'],
      ['end', 10, 'fired'],
    ]);
    expect(await actionsOf(rows[1]?.id ?? '')).toHaveLength(1);
  },
);

it('keeps the 1200 s closing sweep earned before a missed sweep resets the run', async () => {
  const DROPPED = 4_800;
  const RESUME = 5_100;
  const RESUME_EVIDENCE = { at: at(4_500).toISOString(), since: at(1_200).toISOString() };
  let recorded: unknown;
  const { alertId, finished } = await replayHeldSweptEnd(
    'end-replay-reset-evidence',
    905,
    1_200,
    undefined,
    [DROPPED],
    async (second, id) => {
      if (second !== RESUME) return;
      const [row] = await db
        .select({ state: calcState.state })
        .from(calcState)
        .where(and(eq(calcState.deviceKey, id), eq(calcState.name, 'replay')));
      recorded = (row?.state as { sweepRun?: unknown } | undefined)?.sweepRun;
    },
  );
  expect(finished).toBeGreaterThan(RESUME);
  expect(recorded).toEqual(RESUME_EVIDENCE);
  const rows = await firings(alertId);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', -5, 'fired'],
    ['end', 10, 'fired'],
  ]);
  expect(await actionsOf(rows[1]?.id ?? '')).toHaveLength(1);
});

it('keeps an end at 910 s late when its replay was asked after the last prior sweep across a missed sweep', async () => {
  const { alertId, finished } = await replayHeldSweptEnd(
    'end-replay-reset-late',
    4_000,
    1_500,
    undefined,
    [4_800],
  );
  expect(finished).toBeGreaterThan(5_100);
  const rows = await firings(alertId);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', -5, 'fired'],
    ['end', 10, 'late'],
  ]);
  expect(await actionsOf(rows[1]?.id ?? '')).toEqual([]);
});

it('keeps a placed end at 910 s late on the resuming sweep while a heard-only recompute waits', async () => {
  const id = 'heard-only-resuming';
  await unit(id);
  await alarmSensor(id);
  await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: [id], groupIds: [] },
  });
  const alertId = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: [id], groupIds: [] },
  });
  await send(fixes(id, -5, 10, () => 100, undefined, 1));
  await send([placeless(id, 20, { 'io.alarm': true })]);
  expect(await seen(alertId)).toEqual([['start', -5, 'fired']]);
  vi.setSystemTime(at(1_000));
  await requestReplay(id, new Date(0), undefined, true);
  expect((await pendingReplays([id])).get(id)?.heardOnly).toBe(true);
  await db.insert(calcState).values({
    deviceKey: `sweep:${ORG}`,
    name: 'sweep',
    state: { at: at(5_000).toISOString(), since: at(500).toISOString() },
  });
  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  const now = at(5_600);
  try {
    units.replayChunk = 1;
    units.replayChunksPerSweep = 1;
    vi.setSystemTime(now);
    await runSweeps(now);
    expect((await pendingReplays([id])).get(id)?.heardOnly).toBe(true);
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  const rows = await firings(alertId);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', -5, 'fired'],
    ['end', 10, 'late'],
  ]);
  expect(await actionsOf(rows[1]?.id ?? '')).toEqual([]);
  const [kept] = await db
    .select({ state: calcState.state })
    .from(calcState)
    .where(eq(calcState.name, 'sweep'));
  expect(kept?.state).toEqual({ at: now.toISOString(), since: now.toISOString() });
});

it('keeps an end at 910 s late when the first sweep after a long outage is past the latest window', async () => {
  const DAY = 86_400;
  const { alertId, finished } = await replayHeldSweptEnd(
    'end-replay-outage-late',
    1_300,
    3 * DAY + 1_200,
    900,
  );
  expect(finished).toBe(3 * DAY + 6_000);
  const rows = await firings(alertId);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', -5, 'fired'],
    ['end', 10, 'late'],
  ]);
  expect(await actionsOf(rows[1]?.id ?? '')).toEqual([]);
});

it('fires an end at 910 s when its replay was asked at 1201 s before the first sweep at 1500 s', async () => {
  const { alertId, finished } = await replayHeldSweptEnd('end-replay-first-sweep', 1_201, 1_500);
  expect(finished).toBe(6_300);
  const rows = await firings(alertId);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', -5, 'fired'],
    ['end', 10, 'fired'],
  ]);
  expect(await actionsOf(rows[1]?.id ?? '')).toHaveLength(1);
});

it('keeps an end at 910 s late when its replay was asked after an actual 1200 s sweep', async () => {
  const id = 'end-replay-late';
  await unit(id);
  const alertId = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: [id], groupIds: [] },
  });
  vi.setSystemTime(at(1_200));
  await runSweeps(at(1_200));
  await send(fixes(id, -5, 10, () => 100, undefined, 1));
  vi.setSystemTime(at(1_201));
  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  let finished = 0;
  try {
    units.replayChunk = 1;
    units.replayChunksPerSweep = 1;
    await requestReplay(id, new Date(0));
    for (let second = 1_500; second <= 1_500 + 100 * 300; second += 300) {
      vi.setSystemTime(at(second));
      await runSweeps(at(second));
      if (!(await pendingReplays([id])).has(id)) {
        finished = second;
        break;
      }
    }
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  expect(finished).toBe(6_300);
  const rows = await firings(alertId);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', -5, 'fired'],
    ['end', 10, 'late'],
  ]);
  expect(await actionsOf(rows[1]?.id ?? '')).toEqual([]);
});

it('keeps an end at 910 s late and actionless when its replay was asked days later', async () => {
  const DAY = 86_400;
  const { alertId, finished } = await replayHeldSweptEnd(
    'end-replay-days-late',
    3 * DAY + 1_000,
    3 * DAY + 1_200,
  );
  expect(finished).toBe(3 * DAY + 6_000);
  const rows = await firings(alertId);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', -5, 'fired'],
    ['end', 10, 'late'],
  ]);
  expect(await actionsOf(rows[1]?.id ?? '')).toEqual([]);
});

it('records an end found days later late when its start was sent and no end was recorded', async () => {
  await unit('missed-end');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['missed-end'], groupIds: [] },
  });
  await send(fixes('missed-end', 0, 100, () => 100));
  expect(await seen(id)).toEqual([['start', 0, 'fired']]);
  const DAY = 86_400;
  const now = at(3 * DAY + 1_300);
  vi.setSystemTime(now);
  await apply({
    gateway: 't',
    sentAt: now.toISOString(),
    positions: fixes('missed-end', 0, 300, () => 100).map((p) => ({
      ...p,
      receivedAt: now.toISOString(),
    })),
  });
  await requestReplay('missed-end', new Date(0));
  vi.setSystemTime(now);
  await runSweeps(now);
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, f.status])).toEqual([
    ['start', 'fired'],
    ['end', 'late'],
  ]);
  expect(await actionsOf(rows[1]?.id ?? '')).toEqual([]);
});

it('keeps an end-only end behind a long recompute late because it has no fired start, with an old-upload end in the same batch', async () => {
  const pendingId = 'end-pending-batch';
  await unit(pendingId);
  const pendingAlert = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: [pendingId], groupIds: [] },
    edges: ['end'],
  });
  await send(fixes(pendingId, 0, 200, () => 100));
  expect(await firings(pendingAlert)).toEqual([]);
  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  try {
    units.replayChunk = 1;
    units.replayChunksPerSweep = 1;
    await requestReplay(pendingId, new Date(0));
    let second = 0;
    for (let n = 0; n < 100; n += 1) {
      second += 300;
      vi.setSystemTime(at(second));
      await runSweeps(at(second));
      const pending = (await pendingReplays([pendingId])).get(pendingId);
      if (pending?.next === at(200).toISOString()) break;
    }
    expect((await pendingReplays([pendingId])).get(pendingId)?.next).toBe(at(200).toISOString());

    const oldId = 'end-old-batch';
    const oldSecond = -3 * 86_400;
    await unit(oldId);
    const oldAlert = await made({
      trigger: { kind: 'speed', test: 'above', above: 90 },
      units: { unitIds: [oldId], groupIds: [] },
      edges: ['end'],
    });
    const final = second + 300;
    vi.setSystemTime(at(final));
    await apply({
      gateway: 't',
      sentAt: at(final).toISOString(),
      positions: fixes(oldId, oldSecond, oldSecond, () => 100).map((p) => ({
        ...p,
        receivedAt: at(final).toISOString(),
      })),
    });
    await requestReplay(oldId, new Date(0));
    units.replayChunksPerSweep = 4;
    vi.setSystemTime(at(final));
    await runSweeps(at(final));
    expect((await pendingReplays([pendingId])).has(pendingId)).toBe(false);
    expect((await pendingReplays([oldId])).has(oldId)).toBe(false);

    const pendingRows = await firings(pendingAlert);
    expect(pendingRows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
      ['end', 200, 'late'],
    ]);
    expect(await actionsOf(pendingRows[0]?.id ?? '')).toEqual([]);
    const oldRows = await firings(oldAlert);
    expect(oldRows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
      ['end', oldSecond, 'late'],
    ]);
    expect(await actionsOf(oldRows[0]?.id ?? '')).toEqual([]);
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
});

it('does not count an earlier episode fired start for a late swept end', async () => {
  await unit('earlier-start');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['earlier-start'], groupIds: [] },
  });
  await send(fixes('earlier-start', 0, 100, (s) => (s <= 50 ? 100 : 40)));
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 50, 'fired'],
  ]);

  const DAY = 86_400;
  const startAt = DAY;
  const now = at(3 * DAY + 200);
  vi.setSystemTime(now);
  await runSweeps(now);
  await uploadAndRecompute(
    'earlier-start',
    fixes('earlier-start', startAt, startAt + 300, () => 100),
    now,
  );
  vi.setSystemTime(now);
  await runSweeps(now);
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, (f.at.getTime() - START) / S, f.status])).toEqual([
    ['start', 0, 'fired'],
    ['end', 50, 'fired'],
    ['start', startAt, 'late'],
    ['end', startAt + 300, 'late'],
  ]);
  for (const row of rows.filter((f) => f.at.getTime() >= START + startAt * S))
    expect(await actionsOf(row.id)).toEqual([]);
});

it('records an old batch held by the gateway with its original on-time receivedAt late', async () => {
  const DAY = 86_400;
  const now = at(3 * DAY + 200);
  await unit('held-batch');
  const scope = { unitIds: ['held-batch'], groupIds: [] };
  const both = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: scope,
  });
  const ends = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: scope,
    edges: ['end'],
  });
  vi.setSystemTime(now);
  await runSweeps(now);
  await apply({
    gateway: 't',
    sentAt: now.toISOString(),
    positions: fixes('held-batch', 0, 300, () => 100).map((p) => ({
      ...p,
      receivedAt: p.timestamp,
    })),
  });
  await requestReplay('held-batch', new Date(0));
  while ((await pendingReplays(['held-batch'])).has('held-batch')) await runReplays(now);
  vi.setSystemTime(now);
  await runSweeps(now);

  const bothRows = await firings(both);
  expect(bothRows.map((f) => [f.edge, f.status])).toEqual([
    ['start', 'late'],
    ['end', 'late'],
  ]);
  for (const row of bothRows) expect(await actionsOf(row.id)).toEqual([]);
  const endRows = await firings(ends);
  expect(endRows.map((f) => [f.edge, f.status])).toEqual([['end', 'late']]);
  expect(await actionsOf(endRows[0]?.id ?? '')).toEqual([]);
});

it('does not send an end again when an upload moves the episode beginning back', async () => {
  await unit('twice');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['twice'], groupIds: [] },
  });
  await send(fixes('twice', 0, 300, () => 100));
  vi.setSystemTime(at(1_300));
  await runSweeps(at(1_300));
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 300, 'fired'],
  ]);

  const now = at(3 * 86_400 + 200);
  vi.setSystemTime(at(3 * 86_400 - 100));
  await runSweeps(at(3 * 86_400 - 100));
  await uploadAndRecompute(
    'twice',
    fixes('twice', -100, -10, () => 100),
    now,
  );
  vi.setSystemTime(now);
  await runSweeps(now);

  const rows = await firings(id);
  const starts = rows
    .filter((f) => f.edge === 'start')
    .map((f) => [(f.at.getTime() - START) / S, f.status])
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  expect(starts).toEqual([
    [-100, 'late'],
    [0, 'fired'],
  ]);
  const ends = rows.filter((f) => f.edge === 'end');
  expect(ends.map((f) => f.status).sort()).toEqual(['fired', 'late']);
  expect(ends.map((f) => (f.at.getTime() - START) / S)).toEqual([300, 300]);
  for (const end of ends) {
    const actions = await actionsOf(end.id);
    expect(actions).toHaveLength(end.status === 'fired' ? 1 : 0);
  }
  for (const start of rows.filter((f) => f.edge === 'start' && f.status === 'late'))
    expect(await actionsOf(start.id)).toEqual([]);
});

it('keeps a message-closed end late when its age is between the limit and the limit plus the gap', async () => {
  for (const path of ['live', 'recompute']) {
    const id = `close-next-${path}`;
    await unit(id, { leastKm: 0, shortestSeconds: 0 });
    await alarmSensor(id);
    const scope = { unitIds: [id], groupIds: [] };
    const alerts = [
      await made({ trigger: { kind: 'speed', test: 'above', above: 90 }, units: scope }),
      await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' }, units: scope }),
      await made({ trigger: { kind: 'trip' }, units: scope }),
    ];
    const next = 4_520;
    const positions = [
      ...fixes(
        id,
        0,
        200,
        () => 100,
        () => ({ 'io.alarm': true }),
      ),
      ...fixes(
        id,
        next,
        next,
        () => 0,
        () => ({ 'io.alarm': false }),
      ),
    ];
    const now = at(next + 5);
    if (path === 'live') await sendLate(positions, now);
    else {
      await uploadAndRecompute(id, positions, now);
      vi.setSystemTime(now);
      await runSweeps(now);
    }
    for (const alertId of alerts) {
      const rows = await firings(alertId);
      expect(
        rows.map((f) => [f.edge, f.status]),
        `${path} ${alertId}`,
      ).toEqual([
        ['start', 'late'],
        ['end', 'late'],
      ]);
      for (const row of rows) expect(await actionsOf(row.id)).toEqual([]);
    }
  }
});

it('records a start moved earlier by an upload late and acts on it once', async () => {
  await unit('moved-start');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['moved-start'], groupIds: [] },
  });
  await send(fixes('moved-start', 10, 60, () => 100));
  expect(await seen(id)).toEqual([['start', 10, 'fired']]);

  await uploadAndRecompute(
    'moved-start',
    fixes('moved-start', 0, 0, () => 100),
    at(70),
  );

  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, atStart(f), f.status])).toEqual([
    ['start', 0, 'late'],
    ['start', 10, 'fired'],
  ]);
  for (const row of rows) {
    const actions = await actionsOf(row.id);
    expect(actions).toHaveLength(row.status === 'fired' ? 1 : 0);
  }
});

it('acts once per edge when an upload moves the episode beginning earlier', async () => {
  await unit('moved-both');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['moved-both'], groupIds: [] },
  });
  await send(fixes('moved-both', 10, 60, (s) => (s < 60 ? 100 : 40)));
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['end', 50, 'fired'],
  ]);

  await uploadAndRecompute(
    'moved-both',
    fixes('moved-both', 0, 0, () => 100),
    at(70),
  );

  const rows = await firings(id);
  expect(rows.filter((f) => f.edge === 'start').map((f) => [atStart(f), f.status])).toEqual([
    [0, 'late'],
    [10, 'fired'],
  ]);
  const ends = rows.filter((f) => f.edge === 'end');
  expect(ends.map(atStart)).toEqual([50, 50]);
  expect(ends.map((f) => f.status).sort()).toEqual(['fired', 'late']);
  for (const row of rows) {
    const actions = await actionsOf(row.id);
    expect(actions).toHaveLength(row.status === 'fired' ? 1 : 0);
  }
});

it('records a later end of the same episode late after a sweep told its end', async () => {
  await unit('swept-late');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['swept-late'], groupIds: [] },
  });
  await send(fixes('swept-late', 10, 100, () => 100));
  vi.setSystemTime(at(1_300));
  await runSweeps(at(1_300));
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['end', 100, 'fired'],
  ]);

  await uploadAndRecompute(
    'swept-late',
    fixes('swept-late', 0, 170, (s) => (s < 170 ? 100 : 40)),
    at(1_400),
  );

  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, atStart(f), f.status])).toEqual([
    ['start', 0, 'late'],
    ['start', 10, 'fired'],
    ['end', 100, 'fired'],
    ['end', 160, 'late'],
  ]);
  for (const row of rows) {
    const actions = await actionsOf(row.id);
    expect(actions).toHaveLength(row.status === 'fired' ? 1 : 0);
  }
});

it('fires both edges of a new episode after a told end', async () => {
  await unit('next-episode');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['next-episode'], groupIds: [] },
  });
  await send(fixes('next-episode', 0, 60, (s) => (s < 60 ? 100 : 40)));
  expect(await seen(id)).toEqual([
    ['start', 0, 'fired'],
    ['end', 50, 'fired'],
  ]);

  await send(fixes('next-episode', 100, 160, (s) => (s < 160 ? 100 : 40)));
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, atStart(f), f.status])).toEqual([
    ['start', 0, 'fired'],
    ['end', 50, 'fired'],
    ['start', 100, 'fired'],
    ['end', 150, 'fired'],
  ]);
  for (const row of rows) expect(await actionsOf(row.id)).toHaveLength(1);
});

it('scopes a repeated edge to its zone and fires a new episode in another zone', async () => {
  const depot = randomUUID();
  const yard = randomUUID();
  await db.insert(zone).values([
    {
      id: depot,
      name: 'Move Depot',
      kind: 'circle',
      centerLat: 59.33,
      centerLon: 18.06,
      radiusM: 200,
      colour: '#336699',
    },
    {
      id: yard,
      name: 'Move Yard',
      kind: 'circle',
      centerLat: 59.333,
      centerLon: 18.06,
      radiusM: 200,
      colour: '#336699',
    },
  ]);
  await unit('zone-move');
  const id = await made({
    trigger: { kind: 'zone', zoneIds: [depot, yard], groupIds: [], inside: true },
    units: { unitIds: ['zone-move'], groupIds: [] },
  });
  const positions = (from: number, to: number) =>
    Array.from({ length: (to - from) / 10 + 1 }, (_, i) => {
      const s = from + i * 10;
      return {
        ident: 'zone-move',
        timestamp: at(s).toISOString(),
        receivedAt: at(s).toISOString(),
        'position.latitude': 59.328 + s * 0.00002,
        'position.longitude': 18.06,
        'position.speed': 30,
        'position.direction': 0,
        'position.altitude': 20,
        params: { 'position.valid': true, 'jt808.status': 1 },
      } as IngestPosition;
    });
  /// Live only the yard visit: the depot visit before it arrives with the upload.
  await send(positions(200, 370));
  expect((await firings(id)).map((f) => [f.edge, (f.trigger as { zone?: string }).zone])).toEqual([
    ['start', 'Move Yard'],
    ['end', 'Move Yard'],
  ]);

  await uploadAndRecompute('zone-move', positions(0, 370), at(380));

  const rows = await firings(id);
  const of = (name: string) =>
    rows
      .filter((f) => (f.trigger as { zone?: string }).zone === name)
      .map((f): [string, string] => [f.edge, f.status])
      .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  expect(of('Move Depot')).toEqual([
    ['end', 'fired'],
    ['start', 'fired'],
  ]);
  expect(of('Move Yard')).toEqual([
    ['end', 'fired'],
    ['end', 'late'],
    ['start', 'fired'],
    ['start', 'late'],
  ]);
  for (const row of rows) {
    const actions = await actionsOf(row.id);
    expect(actions).toHaveLength(row.status === 'fired' ? 1 : 0);
  }
});

it('records the same end late for an end-only alert and fires a later episode', async () => {
  await unit('end-only');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['end-only'], groupIds: [] },
    edges: ['end'],
  });
  await send(fixes('end-only', 10, 60, (s) => (s < 60 ? 100 : 40)));
  expect(await seen(id)).toEqual([['end', 50, 'fired']]);

  await uploadAndRecompute(
    'end-only',
    fixes('end-only', 0, 0, () => 100),
    at(70),
  );
  let rows = await firings(id);
  expect(rows.map((f) => [f.edge, atStart(f)])).toEqual([
    ['end', 50],
    ['end', 50],
  ]);
  expect(rows.map((f) => f.status).sort()).toEqual(['fired', 'late']);
  for (const row of rows) {
    const actions = await actionsOf(row.id);
    expect(actions).toHaveLength(row.status === 'fired' ? 1 : 0);
  }

  await send(fixes('end-only', 100, 160, (s) => (s < 160 ? 100 : 40)));
  rows = await firings(id);
  const later = rows.filter((f) => atStart(f) === 150);
  expect(later.map((f) => [f.edge, f.status])).toEqual([['end', 'fired']]);
  expect(await actionsOf(later[0]?.id ?? '')).toHaveLength(1);
});

it('does not count firings from before the trigger last changed', async () => {
  await unit('edited-trigger');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['edited-trigger'], groupIds: [] },
  });
  await send(fixes('edited-trigger', 10, 60, (s) => (s < 60 ? 100 : 40)));
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['end', 50, 'fired'],
  ]);

  /// Saved again at 55 s: what fired before is not news to the changed condition.
  await db
    .update(alert)
    .set({ triggerEditedAt: at(55) })
    .where(eq(alert.id, id));
  await uploadAndRecompute(
    'edited-trigger',
    fixes('edited-trigger', 0, 0, () => 100),
    at(70),
  );

  const rows = await firings(id);
  expect(rows.filter((f) => f.edge === 'start').map((f) => [atStart(f), f.status])).toEqual([
    [10, 'fired'],
  ]);
  const ends = rows.filter((f) => f.edge === 'end');
  expect(ends.map(atStart)).toEqual([50, 50]);
  expect(ends.map((f) => f.status)).toEqual(['fired', 'fired']);
  for (const end of ends) expect(await actionsOf(end.id)).toHaveLength(1);
});

it('fires both edges of an earlier episode revealed after a later one was told', async () => {
  await unit('earlier-both');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['earlier-both'], groupIds: [] },
  });
  await send(fixes('earlier-both', 100, 160, (s) => (s < 160 ? 100 : 40)));
  expect(await seen(id)).toEqual([
    ['start', 100, 'fired'],
    ['end', 150, 'fired'],
  ]);

  await uploadAndRecompute(
    'earlier-both',
    fixes('earlier-both', 0, 60, (s) => (s < 60 ? 100 : 40)),
    at(170),
  );

  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, atStart(f), f.status])).toEqual([
    ['start', 0, 'fired'],
    ['end', 50, 'fired'],
    ['start', 100, 'fired'],
    ['end', 150, 'fired'],
  ]);
  for (const row of rows) expect(await actionsOf(row.id)).toHaveLength(1);
});

it('fires both edges of an earlier episode when replay runs in single-fix chunks', async () => {
  await unit('earlier-chunks');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['earlier-chunks'], groupIds: [] },
  });
  await send(fixes('earlier-chunks', 100, 160, (s) => (s < 160 ? 100 : 40)));
  expect(await seen(id)).toEqual([
    ['start', 100, 'fired'],
    ['end', 150, 'fired'],
  ]);

  const units = limits.units as { replayChunk: number };
  const chunk = units.replayChunk;
  try {
    units.replayChunk = 1;
    await uploadAndRecompute(
      'earlier-chunks',
      fixes('earlier-chunks', 0, 60, (s) => (s < 60 ? 100 : 40)),
      at(170),
    );
  } finally {
    units.replayChunk = chunk;
  }

  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, atStart(f), f.status])).toEqual([
    ['start', 0, 'fired'],
    ['end', 50, 'fired'],
    ['start', 100, 'fired'],
    ['end', 150, 'fired'],
  ]);
  for (const row of rows) expect(await actionsOf(row.id)).toHaveLength(1);
});

it('keeps a moved beginning late when replay runs in single-fix chunks', async () => {
  await unit('moved-chunks');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['moved-chunks'], groupIds: [] },
  });
  await send(fixes('moved-chunks', 10, 60, (s) => (s < 60 ? 100 : 40)));
  expect(await seen(id)).toEqual([
    ['start', 10, 'fired'],
    ['end', 50, 'fired'],
  ]);

  const units = limits.units as { replayChunk: number };
  const chunk = units.replayChunk;
  try {
    units.replayChunk = 1;
    await uploadAndRecompute(
      'moved-chunks',
      fixes('moved-chunks', 0, 0, () => 100),
      at(70),
    );
  } finally {
    units.replayChunk = chunk;
  }

  const rows = await firings(id);
  expect(rows.filter((f) => f.edge === 'start').map((f) => [atStart(f), f.status])).toEqual([
    [0, 'late'],
    [10, 'fired'],
  ]);
  const ends = rows.filter((f) => f.edge === 'end');
  expect(ends.map(atStart)).toEqual([50, 50]);
  expect(ends.map((f) => f.status).sort()).toEqual(['fired', 'late']);
  for (const row of rows) {
    const actions = await actionsOf(row.id);
    expect(actions).toHaveLength(row.status === 'fired' ? 1 : 0);
  }
});

it('fires the earlier start of a start-only alert once its end arrives in a later chunk', async () => {
  await unit('earlier-start-only');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['earlier-start-only'], groupIds: [] },
    edges: ['start'],
  });
  await send(fixes('earlier-start-only', 100, 160, (s) => (s < 160 ? 100 : 40)));
  expect(await seen(id)).toEqual([['start', 100, 'fired']]);

  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  let heldBack = false;
  try {
    units.replayChunk = 1;
    units.replayChunksPerSweep = 1;
    vi.setSystemTime(at(170));
    await apply({
      gateway: 't',
      sentAt: at(170).toISOString(),
      positions: fixes('earlier-start-only', 0, 60, (s) => (s < 60 ? 100 : 40)).map((p) => ({
        ...p,
        receivedAt: at(170).toISOString(),
      })),
    });
    await requestReplay('earlier-start-only', new Date(0));
    for (
      let n = 0;
      n < 100 && (await pendingReplays(['earlier-start-only'])).has('earlier-start-only');
      n += 1
    ) {
      await runReplays(at(170));
      const early = (await firings(id)).filter((f) => f.edge === 'start' && atStart(f) === 0);
      if (early.length > 0 && !heldBack) {
        heldBack = true;
        expect(early.map((f) => f.status)).toEqual(['late']);
        expect(await actionsOf(early[0]?.id ?? '')).toEqual([]);
        expect((await firings(id)).filter((f) => f.edge === 'end')).toEqual([]);
      }
    }
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }

  expect(heldBack).toBe(true);
  expect((await pendingReplays(['earlier-start-only'])).has('earlier-start-only')).toBe(false);
  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, atStart(f), f.status])).toEqual([
    ['start', 0, 'fired'],
    ['start', 100, 'fired'],
  ]);
  for (const row of rows) expect(await actionsOf(row.id)).toHaveLength(1);
});

it('keeps a moved beginning of a start-only alert late in single-fix chunks', async () => {
  await unit('moved-start-only');
  const id = await made({
    trigger: { kind: 'speed', test: 'above', above: 90 },
    units: { unitIds: ['moved-start-only'], groupIds: [] },
    edges: ['start'],
  });
  await send(fixes('moved-start-only', 10, 60, (s) => (s < 60 ? 100 : 40)));
  expect(await seen(id)).toEqual([['start', 10, 'fired']]);

  const units = limits.units as { replayChunk: number };
  const chunk = units.replayChunk;
  try {
    units.replayChunk = 1;
    await uploadAndRecompute(
      'moved-start-only',
      fixes('moved-start-only', 0, 0, () => 100),
      at(70),
    );
  } finally {
    units.replayChunk = chunk;
  }

  const rows = await firings(id);
  expect(rows.map((f) => [f.edge, atStart(f), f.status])).toEqual([
    ['start', 0, 'late'],
    ['start', 10, 'fired'],
  ]);
  for (const row of rows) {
    const actions = await actionsOf(row.id);
    expect(actions).toHaveLength(row.status === 'fired' ? 1 : 0);
  }
});
