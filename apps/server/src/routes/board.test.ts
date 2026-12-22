// What reaches the board. Every event is stored; with no alert, none is a card, a letter, a push or
// a shout, and reports still count them all. An alert's task action is the only way onto the board.
import type { IngestEvent } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { alertFiring, event, user, vehicle } = await import('../db/schema.js');
const { ingest } = await import('./ingest.js');
const { Hono } = await import('hono');
const { jobs } = await import('../ports/index.js');
const { runFirings, saveAlert } = await import('../domain/alerts/index.js');
const { searchEvents } = await import('../domain/events/index.js');
const { parseSpec, runSpec } = await import('../domain/dashboards/report.js');
const { subscribe } = await import('../infra/stream.js');

const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', owner);
  await next();
});
app.route('/ingest', ingest);

const IDENT = 'cam-board';
let no = 0;

/// Dated now, so an alert made before it is in time to hear it.
function alarm(type: string, severity: number): IngestEvent {
  no += 1;
  const at = new Date().toISOString();
  return {
    key: `${type}-${severity}-${no}`,
    ident: IDENT,
    type,
    severity,
    occurredAt: at,
    receivedAt: at,
    confidence: null,
    lat: null,
    lon: null,
    speedKmh: null,
    source: 'test',
  };
}

/// Sends a batch and answers what was said down the console's stream while it was taken in.
async function send(events: IngestEvent[]) {
  const heard: { kind: string }[] = [];
  const off = subscribe((shout) => heard.push(shout));
  if (!off) throw new Error('the hub refused a listener this test needs');
  try {
    const res = await app.request('/ingest', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gateway: 'test', sentAt: new Date().toISOString(), events }),
    });
    expect(res.status).toBe(202);
    await jobs().run('intake');
  } finally {
    off();
  }
  return heard.map((shout) => shout.kind);
}

const stored = async (key: string) =>
  (
    await db
      .select()
      .from(event)
      .where(eq(event.key, `${IDENT}:${key}`))
  )[0];

await db.insert(vehicle).values({ id: 'veh-board', ident: IDENT, name: 'Board' });
await db.insert(user).values(owner);
await db
  .insert(user)
  .values({ ...owner, id: 'u-operator', email: 'op@example.com', name: 'Op', role: 'operator' });

it('stores every event off the board while no alert exists, and tells nobody', async () => {
  const brake = alarm('harsh_brake', 9);
  const odd = alarm('anything_at_all', 0);
  const heard = await send([brake, odd]);

  expect(await stored(brake.key)).toMatchObject({ onBoard: false, severity: 9, assigneeId: null });
  expect(await stored(odd.key)).toMatchObject({ onBoard: false, severity: 0 });
  expect(heard).not.toContain('alarm');
  expect(await db.select().from(alertFiring)).toEqual([]);
  expect((await searchEvents({}, 'UTC')).total).toBe(0);

  const today = new Date().toISOString().slice(0, 10);
  const parsed = parseSpec({
    source: 'events',
    window: { from: today, to: today },
    groupBy: [{ field: 'type' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  expect((await runSpec(parsed.spec, 'UTC')).rows).toEqual(
    expect.arrayContaining([
      { type: 'harsh_brake', events: 1 },
      { type: 'anything_at_all', events: 1 },
    ]),
  );
});

it('puts on the board what an alert with a task names, at its level, and nothing else', async () => {
  const saved = await saveAlert(
    {
      name: 'Hard stops',
      level: 'high',
      trigger: { kind: 'event', types: ['harsh_brake'] },
      edges: ['start'],
      actions: [{ kind: 'task', assignee: 'u-operator', note: '' }],
    },
    { id: owner.id, name: owner.name },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));

  const brake = alarm('harsh_brake', 1);
  const idle = alarm('idling', 9);
  await send([brake, idle]);
  expect(await stored(brake.key)).toMatchObject({ onBoard: false });

  await runFirings(new Date());
  expect(await stored(brake.key)).toMatchObject({
    onBoard: true,
    severity: 5,
    assigneeId: 'u-operator',
  });
  expect(await stored(idle.key)).toMatchObject({ onBoard: false });
  const board = await searchEvents({}, 'UTC');
  expect(board.events.map((card) => card.event.id)).toEqual([(await stored(brake.key))?.id]);
});
