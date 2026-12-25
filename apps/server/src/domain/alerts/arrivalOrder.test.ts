// A live start is only closed before a later recompute start when the end that closed it had
// arrived by the time the later start's own message did: both orders, both threads, both edges.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, interval, vehicle } = await import('../../db/schema.js');
const { apply, ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay, runReplays } = await import(
  '../../adapters/engine/index.js'
);
const { limits } = await import('../../config/limits.js');
const { asc, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();
const TASK = { kind: 'task', assignee: null, note: '' } as const;
type Edges = NonNullable<AlertBody['edges']>;

const fix = (ident: string, second: number, active: boolean, received: number): IngestPosition => ({
  ident,
  timestamp: iso(second),
  receivedAt: iso(received),
  'position.latitude': 59.33 + second / 100_000,
  'position.longitude': 18.06,
  'position.speed': active ? 100 : 0,
  'position.direction': 45,
  'position.altitude': 20,
  params: {
    'position.valid': true,
    'jt808.status': 1,
    'io.alarm': active,
  },
});

async function unit(id: string, kind: 'speed' | 'sensor') {
  const ident = `ident-${id}`;
  await db.insert(vehicle).values({ id, ident, name: id, protocol: 'jt808' });
  if (kind === 'sensor')
    await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  return ident;
}

async function made(id: string, kind: 'speed' | 'sensor', edges: Edges) {
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [TASK],
      edges,
      units: { unitIds: [id], groupIds: [] },
      trigger:
        kind === 'speed'
          ? { kind: 'speed', test: 'above', above: 90 }
          : { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      timing: { forAtLeastS: 0, ignoreUnderS: 0 },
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

async function ingest(positions: IngestPosition[], now: number) {
  vi.setSystemTime(at(now));
  await ingestBatch({ gateway: 't', sentAt: iso(now), positions });
}

async function stage(positions: IngestPosition[], now: number) {
  vi.setSystemTime(at(now));
  await apply({ gateway: 't', sentAt: iso(now), positions });
}

const firings = async (alertId: string) =>
  await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));

const actionsOf = async (firingId: string) =>
  await db.select().from(alertAction).where(eq(alertAction.firingId, firingId));

async function finish(id: string, now: number) {
  for (let n = 0; n < 60 && (await pendingReplays([id])).has(id); n += 1) {
    vi.setSystemTime(at(now));
    await runReplays(at(now));
  }
}

const EDGES: Edges[] = [['start', 'end'], ['start']];
type Case = { kind: 'speed' | 'sensor'; edges: Edges; order: 'before' | 'after' };
const CASES: Case[] = (['speed', 'sensor'] as const).flatMap((kind) =>
  EDGES.flatMap((edges) => (['before', 'after'] as const).map((order) => ({ kind, edges, order }))),
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each(CASES)(
  'a $kind alert with $edges edges when the end is received $order the new start',
  async ({ kind, edges, order }: Case) => {
    const id = `arrival-${kind}-${edges.join('-')}-${order}`;
    const ident = await unit(id, kind);
    const alertId = await made(id, kind, edges);
    await requestReplay(id, new Date(0));
    if (order === 'before') {
      await ingest([fix(ident, 0, true, 0)], 5);
      await stage([fix(ident, 50, false, 50)], 55);
      await ingest([fix(ident, 100, true, 100)], 105);
    } else {
      await ingest([fix(ident, 0, true, 0), fix(ident, 100, true, 100)], 105);
      await ingest([fix(ident, 50, false, 150)], 155);
    }
    await finish(id, 160);
    const start = (await firings(alertId)).find(
      (row) => row.edge === 'start' && row.at.getTime() === at(100).getTime(),
    );
    expect(start?.status).toBe(order === 'before' ? 'fired' : 'late');
    expect(await actionsOf(start?.id ?? '')).toHaveLength(order === 'before' ? 1 : 0);
  },
);

/// A message with no place and no sensor value: neither thread's alert reads it.
const loose = (ident: string, second: number, received: number): IngestPosition => ({
  ident,
  timestamp: iso(second),
  receivedAt: iso(received),
  'position.latitude': 0,
  'position.longitude': 0,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': false },
});

it.each([{ kind: 'speed' }, { kind: 'sensor' }] as const)(
  'a $kind alert does not repeat its start when only a message it does not read arrived before the late end',
  async ({ kind }) => {
    const id = `arrival-${kind}-placeless-late`;
    const ident = await unit(id, kind);
    const alertId = await made(id, kind, ['start']);
    await requestReplay(id, new Date(0));
    await ingest([fix(ident, 0, true, 0)], 5);
    await ingest([loose(ident, 25, 25)], 30);
    await ingest([fix(ident, 100, true, 100)], 105);
    await ingest([fix(ident, 50, false, 150)], 155);
    await finish(id, 160);
    const start = (await firings(alertId)).find(
      (row) => row.edge === 'start' && row.at.getTime() === at(100).getTime(),
    );
    expect(start?.status).toBe('late');
    expect(await actionsOf(start?.id ?? '')).toHaveLength(0);
  },
);

it.each([{ kind: 'speed' }, { kind: 'sensor' }] as const)(
  'a $kind alert notifies its start when the message closing the end arrived in time',
  async ({ kind }) => {
    const id = `arrival-${kind}-placeless-before`;
    const ident = await unit(id, kind);
    const alertId = await made(id, kind, ['start']);
    await requestReplay(id, new Date(0));
    await ingest([fix(ident, 0, true, 0)], 5);
    await ingest([loose(ident, 25, 25)], 30);
    await stage([fix(ident, 50, false, 50)], 55);
    await ingest([fix(ident, 100, true, 100)], 105);
    await finish(id, 160);
    const start = (await firings(alertId)).find(
      (row) => row.edge === 'start' && row.at.getTime() === at(100).getTime(),
    );
    expect(start?.status).toBe('fired');
    expect(await actionsOf(start?.id ?? '')).toHaveLength(1);
  },
);

/// A told speed start whose "for at least" late slow fixes took away, so no interval holds it. The
/// last batch brings one of them after the new start when `later`.
it.each([{ later: false }, { later: true }])(
  'a start after a told episode that left no interval, a fix between them arriving after it: $later',
  async ({ later }) => {
    const id = `arrival-vanished-${later}`;
    const ident = await unit(id, 'speed');
    const alertId = await made(id, 'speed', ['start']);
    await db
      .update(alert)
      .set({ timing: { forAtLeastS: 15, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null } })
      .where(eq(alert.id, alertId));
    await requestReplay(id, new Date(0));
    await ingest([fix(ident, 0, false, 0), fix(ident, 10, true, 10)], 11);
    await ingest([fix(ident, 20, true, 20), fix(ident, 30, true, 30)], 31);
    await ingest([fix(ident, 40, false, 40)], 41);
    expect((await firings(alertId)).map((row) => row.status)).toEqual(['fired']);
    await ingest(
      [15, 25, 100, 120, 130].map((second) => fix(ident, second, second >= 100, 131)),
      131,
    );
    if (later) await ingest([fix(ident, 50, false, 135)], 135);
    await finish(id, 160);
    const start = (await firings(alertId)).find((row) => row.at.getTime() === at(120).getTime());
    expect(start?.status).toBe(later ? 'late' : 'fired');
    expect(await actionsOf(start?.id ?? '')).toHaveLength(later ? 0 : 1);
  },
);

const MOVED_LATER = (['speed', 'sensor'] as const).flatMap((kind) =>
  (['open', 'after', 'at'] as const).map((ending) => ({
    kind,
    ending,
    label:
      ending === 'open'
        ? 'still open'
        : ending === 'after'
          ? 'closed after the new start'
          : 'closed at the new start',
    seconds: ending === 'open' ? [15, 40, 50, 60] : [15, 40, 50, 60, 70, 80],
    activeThrough: ending === 'at' ? 40 : 60,
  })),
);

it.each(MOVED_LATER)(
  'a $kind alert stays silent when a late fix moves its told start later: $label',
  async ({ kind, ending, seconds, activeThrough }) => {
    const id = `arrival-${kind}-moved-later-${ending}`;
    const ident = await unit(id, kind);
    const alertId = await made(id, kind, ['start']);
    await db
      .update(alert)
      .set({ timing: { forAtLeastS: 15, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null } })
      .where(eq(alert.id, alertId));
    await requestReplay(id, new Date(0));
    await ingest([fix(ident, 0, false, 0), fix(ident, 10, true, 10)], 11);
    await ingest([fix(ident, 20, true, 20), fix(ident, 30, true, 30)], 31);
    const told = (await firings(alertId)).find((row) => row.at.getTime() === at(30).getTime());
    expect(told?.status).toBe('fired');
    expect(await actionsOf(told?.id ?? '')).toHaveLength(1);
    await ingest(
      seconds.map((second) => fix(ident, second, second >= 40 && second <= activeThrough, 81)),
      81,
    );
    await finish(id, 81);
    const starts = await firings(alertId);
    expect(starts.map((row) => ({ at: row.at.toISOString(), status: row.status }))).toEqual([
      { at: iso(30), status: 'fired' },
      { at: iso(40), status: 'late' },
    ]);
    expect(await actionsOf(starts[1]?.id ?? '')).toHaveLength(0);
  },
);

it.each([{ kind: 'speed' }, { kind: 'sensor' }] as const)(
  'a $kind alert tells the end when a late fix moves its told start later',
  async ({ kind }) => {
    const id = `arrival-${kind}-moved-later-end`;
    const ident = await unit(id, kind);
    const alertId = await made(id, kind, ['start', 'end']);
    await db
      .update(alert)
      .set({ timing: { forAtLeastS: 15, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null } })
      .where(eq(alert.id, alertId));
    await requestReplay(id, new Date(0));
    await ingest([fix(ident, 0, false, 0), fix(ident, 10, true, 10)], 11);
    await ingest([fix(ident, 20, true, 20), fix(ident, 30, true, 30)], 31);
    await ingest(
      [15, 40, 50, 60, 70, 80].map((second) =>
        fix(ident, second, second >= 40 && second <= 60, 81),
      ),
      81,
    );
    await finish(id, 81);
    const rows = await firings(alertId);
    const actual = [];
    for (const row of rows) {
      actual.push([
        row.edge,
        (row.at.getTime() - START) / S,
        row.status,
        (await actionsOf(row.id)).length,
      ]);
    }
    expect(actual).toEqual([
      ['start', 30, 'fired', 1],
      ['start', 40, 'late', 0],
      ['end', 60, 'fired', 1],
    ]);
  },
);

it('a replacement trip start dropped as too short does not notify again', async () => {
  const id = 'arrival-dropped-replacement-trip';
  const ident = `ident-${id}`;
  await db.insert(vehicle).values({
    id,
    ident,
    name: id,
    protocol: 'jt808',
    trip: { detection: 'speed', stillSeconds: 20, minMovingSeconds: 15, shortestSeconds: 300 },
  });
  const alertId = await made(id, 'speed', ['start']);
  await db
    .update(alert)
    .set({ trigger: { kind: 'trip' } })
    .where(eq(alert.id, alertId));
  await requestReplay(id, new Date(0));
  await ingest([fix(ident, 0, false, 0), fix(ident, 10, true, 10)], 11);
  await ingest([fix(ident, 40, true, 40)], 41);
  const told = (await firings(alertId)).find((row) => row.at.getTime() === at(40).getTime());
  expect(told?.status).toBe('fired');
  expect(await actionsOf(told?.id ?? '')).toHaveLength(1);
  await ingest(
    [15, 50, 60, 70, 80, 90, 100, 110, 120, 130].map((second) =>
      fix(ident, second, second >= 50 && second < 100, 131),
    ),
    131,
  );
  await finish(id, 160);
  const actual = [];
  for (const row of await firings(alertId)) {
    actual.push({
      at: row.at.toISOString(),
      status: row.status,
      actions: (await actionsOf(row.id)).length,
    });
  }
  expect(actual).toEqual([
    { at: iso(40), status: 'fired', actions: 1 },
    { at: iso(60), status: 'late', actions: 0 },
  ]);
  expect(
    await db
      .select()
      .from(interval)
      .where(eq(interval.type, `alert-${alertId}`)),
  ).toEqual([]);
});

it.each([
  {
    detail: 'between visible fixes',
    candidate: 160,
    late: [15, 130, 160],
    minMovingSeconds: 15,
    toldAt: 40,
  },
  {
    detail: 'at the candidate start',
    candidate: 100,
    late: [100, 130, 160],
    minMovingSeconds: 0,
    toldAt: 10,
  },
])(
  'a dropped told trip does not silence a distinct trip after a message gap $detail',
  async ({ candidate, late, minMovingSeconds, toldAt }) => {
    const id = `arrival-dropped-trip-gap-${candidate}`;
    const ident = `ident-${id}`;
    await db.insert(vehicle).values({
      id,
      ident,
      name: id,
      protocol: 'jt808',
      trip: {
        detection: 'speed',
        stillSeconds: 900,
        minMovingSeconds,
        shortestSeconds: 300,
        gapMinutes: 1,
      },
    });
    const alertId = await made(id, 'speed', ['start']);
    await db
      .update(alert)
      .set({ trigger: { kind: 'trip' } })
      .where(eq(alert.id, alertId));
    await requestReplay(id, new Date(0));
    await ingest([fix(ident, 0, false, 0), fix(ident, 10, true, 10)], 11);
    await ingest([fix(ident, 40, true, 40)], 41);
    const told = (await firings(alertId)).find((row) => row.at.getTime() === at(toldAt).getTime());
    expect(told?.status).toBe('fired');
    expect(await actionsOf(told?.id ?? '')).toHaveLength(1);
    await ingest(
      late.map((second) => fix(ident, second, second !== 15, 161)),
      161,
    );
    await finish(id, 200);
    const actual = [];
    for (const row of await firings(alertId)) {
      actual.push({
        at: row.at.toISOString(),
        status: row.status,
        actions: (await actionsOf(row.id)).length,
      });
    }
    expect(actual).toEqual([
      { at: iso(toldAt), status: 'fired', actions: 1 },
      { at: iso(candidate), status: 'fired', actions: 1 },
    ]);
  },
);

it('a trip start is told after a told trip that was dropped as too short', async () => {
  const id = 'arrival-dropped-trip';
  const ident = `ident-${id}`;
  await db.insert(vehicle).values({
    id,
    ident,
    name: id,
    protocol: 'jt808',
    trip: { detection: 'speed', stillSeconds: 20, minMovingSeconds: 5, shortestSeconds: 120 },
  });
  const alertId = await made(id, 'speed', ['start']);
  await db
    .update(alert)
    .set({ trigger: { kind: 'trip' } })
    .where(eq(alert.id, alertId));
  const drive = (from: number, to: number, active: boolean, received: number) =>
    Array.from({ length: (to - from) / 10 + 1 }, (_, n) =>
      fix(ident, from + n * 10, active, received),
    );
  await requestReplay(id, new Date(0));
  await ingest(drive(0, 30, false, 31), 31);
  await ingest(drive(40, 80, true, 81), 81);
  await ingest(drive(90, 200, false, 201), 201);
  expect((await firings(alertId)).map((row) => row.status)).toEqual(['fired']);
  await ingest([fix(ident, 195, false, 501), ...drive(210, 500, true, 501)], 501);
  await finish(id, 510);
  const starts = await firings(alertId);
  expect(starts.map((row) => row.status)).toEqual(['fired', 'fired']);
  expect(await actionsOf(starts[1]?.id ?? '')).toHaveLength(1);
});

/// The recompute finds an episode from 0 to 10 s before the told start at 100 s; `ended` closes the
/// told one live too, so an end told later exists when the earlier end is judged.
it.each(
  EDGES.flatMap((edges) =>
    [false, true].map((ended) => ({ edges, ended, title: edges.join('-') })),
  ),
)(
  'an alert on $title tells an earlier episode whatever the chunk, the told one ended: $ended',
  async ({ edges, ended, title }) => {
    const units = limits.units as { replayChunk: number };
    const was = units.replayChunk;
    const told = [];
    try {
      for (const chunk of [1, 5000]) {
        units.replayChunk = chunk;
        const id = `arrival-chunk-${title}-${ended}-${chunk}`;
        const ident = await unit(id, 'speed');
        const alertId = await made(id, 'speed', edges);
        await requestReplay(id, new Date(0));
        await ingest([fix(ident, 100, true, 100)], 101);
        if (ended) await ingest([fix(ident, 110, false, 110)], 111);
        await ingest(
          [0, 10, 50, 120].map((second) => fix(ident, second, second !== 50, 121)),
          121,
        );
        await finish(id, 130);
        const rows = [];
        for (const row of await firings(alertId))
          rows.push([
            row.edge,
            (row.at.getTime() - START) / S,
            row.status,
            (await actionsOf(row.id)).length,
          ]);
        told.push(rows);
      }
    } finally {
      units.replayChunk = was;
    }
    expect(told[0]).toEqual(told[1]);
    expect(told[0]).toContainEqual(['start', 0, 'fired', 1]);
  },
);

/// Buffered messages arrive 1000 s after they were stamped, so the second recompute cannot tell from
/// the live feed's reach that the moved start at 40 belongs to the episode told at 30.
it.each([1, 5000])(
  'a second recompute in chunks of %d leaves a moved start of a told episode silent',
  async (chunk) => {
    const units = limits.units as { replayChunk: number };
    const was = units.replayChunk;
    try {
      units.replayChunk = chunk;
      const id = `arrival-moved-again-${chunk}`;
      const ident = await unit(id, 'speed');
      const alertId = await made(id, 'speed', ['start']);
      await db
        .update(alert)
        .set({ timing: { forAtLeastS: 15, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null } })
        .where(eq(alert.id, alertId));
      const send = (seconds: number[], slow: number[], now: number) =>
        ingest(
          seconds.map((second) => fix(ident, second, !slow.includes(second), now)),
          now,
        );
      await requestReplay(id, new Date(0));
      await send([0, 10], [0], 1000);
      await send([20, 30], [], 1010);
      await send([15, 40, 50, 60, 70, 80], [15, 70, 80], 1020);
      await finish(id, 1021);
      const moved = async () =>
        (await firings(alertId)).slice(0, 2).map((row) => [row.at, row.status]);
      const told = [
        [at(30), 'fired'],
        [at(40), 'late'],
      ];
      expect(await moved()).toEqual(told);
      await send([90, 100, 110, 120], [90], 1030);
      await requestReplay(id, new Date(0));
      await send([130], [], 1040);
      await finish(id, 1050);
      expect(await moved()).toEqual(told);
    } finally {
      units.replayChunk = was;
    }
  },
);

/// Late messages split the episode told live from 10 to 100 s: its first half ends at 40, under the
/// key of the end told at 100.
it.each([1, 5000])(
  'an episode split by late messages tells its first half in chunks of %d',
  async (chunk) => {
    const units = limits.units as { replayChunk: number };
    const was = units.replayChunk;
    try {
      units.replayChunk = chunk;
      const id = `arrival-split-${chunk}`;
      const ident = await unit(id, 'speed');
      const alertId = await made(id, 'speed', ['start', 'end']);
      await db
        .update(alert)
        .set({ timing: { forAtLeastS: 15, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null } })
        .where(eq(alert.id, alertId));
      await ingest([fix(ident, 10, true, 101), fix(ident, 100, true, 101)], 101);
      await ingest([fix(ident, 110, false, 111)], 111);
      await ingest(
        [30, 40, 50].map((second) => fix(ident, second, second !== 50, 121)),
        121,
      );
      await finish(id, 122);
      const first = (await firings(alertId)).find(
        (row) => row.edge === 'start' && row.at.getTime() === at(30).getTime(),
      );
      expect(first?.status).toBe('fired');
      expect(await actionsOf(first?.id ?? '')).toHaveLength(1);
    } finally {
      units.replayChunk = was;
    }
  },
);
