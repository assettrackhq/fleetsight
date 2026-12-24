// A live start is only closed before a later recompute start when the end that closed it had
// arrived by the time the later start's own message did: both orders, both threads, both edges.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, vehicle } = await import('../../db/schema.js');
const { apply, ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay, runReplays } = await import(
  '../../adapters/engine/index.js'
);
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
