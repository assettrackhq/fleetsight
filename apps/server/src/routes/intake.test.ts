import type { IngestEvent } from '@fleetsight-core/contract';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { event, user, vehicle } = await import('../db/schema.js');
const { ingest } = await import('./ingest.js');
const { settings } = await import('./settings.js');
const { users } = await import('./users.js');
const { Hono } = await import('hono');
const { jobs } = await import('../ports/index.js');

const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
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
app.route('/settings', settings);
app.route('/users', users);

const IDENT = 'cam-intake';
let no = 0;

function alarm(type: string, severity: number): IngestEvent {
  no += 1;
  const at = new Date(Date.UTC(2026, 4, 4, 8, no)).toISOString();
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

async function send(events: IngestEvent[]) {
  const res = await app.request('/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ gateway: 'test', sentAt: new Date().toISOString(), events }),
  });
  expect(res.status).toBe(202);
  await jobs().run('intake');
}

async function setIntake(intake: unknown) {
  const res = await app.request('/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ intake }),
  });
  return res;
}

async function card(key: string) {
  const row = (await db.select().from(event))
    // Ingest namespaces a gateway's key by the camera that sent it.
    .find((e) => e.key === `${IDENT}:${key}`);
  if (!row) throw new Error(`no event ${key}`);
  return { onBoard: row.onBoard, assigneeId: row.assigneeId };
}

await db.insert(vehicle).values({ id: 'veh-intake', ident: IDENT, name: 'Intake' });
await db.insert(user).values(owner);
await db
  .insert(user)
  .values({ ...owner, id: 'u-operator', email: 'op@example.com', name: 'Op', role: 'operator' });

it('cards every event until an install says otherwise', async () => {
  const first = alarm('anything_at_all', 0);
  await send([first]);

  expect(await card(first.key)).toEqual({ onBoard: true, assigneeId: null });
});

it('cards the named types above the bar and keeps the rest off the board', async () => {
  expect(
    (await setIntake({ types: ['harsh_brake'], minSeverity: 3, defaultAssigneeId: 'u-operator' }))
      .status,
  ).toBe(200);

  const wanted = alarm('harsh_brake', 4);
  const tooMild = alarm('harsh_brake', 2);
  const otherType = alarm('idling', 9);
  await send([wanted, tooMild, otherType]);

  /// Intake decides what is work, never what is kept: all three are stored, two off the board.
  expect(await card(wanted.key)).toEqual({ onBoard: true, assigneeId: 'u-operator' });
  expect(await card(tooMild.key)).toEqual({ onBoard: false, assigneeId: null });
  expect(await card(otherType.key)).toEqual({ onBoard: false, assigneeId: null });
});

it('refuses a default assignee who does not exist', async () => {
  const res = await setIntake({ types: [], minSeverity: 0, defaultAssigneeId: 'u-ghost' });
  expect(res.status).toBe(400);
});

it('refuses a severity bar that is not a whole number', async () => {
  expect((await setIntake({ types: [], minSeverity: -1 })).status).toBe(400);
  expect((await setIntake({ types: [], minSeverity: 1.5 })).status).toBe(400);
});

/// The failure this guards: the id stayed in `setting` after the account went, and the next batch
/// hit a foreign key that resolved to nobody, which fails the whole ingest transaction.
it('forgets a default assignee who is removed, and keeps ingesting', async () => {
  expect(
    (await setIntake({ types: [], minSeverity: 0, defaultAssigneeId: 'u-operator' })).status,
  ).toBe(200);
  const gone = await app.request('/users/u-operator', { method: 'DELETE' });
  expect(gone.status).toBe(200);

  const read = await app.request('/settings');
  const body = (await read.json()) as { intake: { defaultAssigneeId: string | null } };
  expect(body.intake.defaultAssigneeId).toBeNull();

  const after = alarm('harsh_brake', 5);
  await send([after]);
  expect(await card(after.key)).toEqual({ onBoard: true, assigneeId: null });
});

/// The chain the console depends on: a card appears and a person is told in the same pass. The hub
/// is imported here rather than tested on its own, because what matters is which events reach it.
it('says an alarm down the stream for a card, and nothing for what is kept unseen', async () => {
  const { subscribe } = await import('../infra/stream.js');
  expect(
    (await setIntake({ types: ['harsh_brake'], minSeverity: 3, defaultAssigneeId: null })).status,
  ).toBe(200);

  const heard: { kind: string; unit?: string }[] = [];
  const off = subscribe((shout) => heard.push(shout));
  if (!off) throw new Error('the hub refused a listener this test needs');
  try {
    const carded = alarm('harsh_brake', 4);
    const unseen = alarm('idling', 9);
    await send([carded, unseen]);

    expect(heard.filter((s) => s.kind === 'alarm')).toEqual([
      {
        kind: 'alarm',
        id: expect.any(String),
        unit: 'Intake',
        unitId: 'veh-intake',
        groups: [],
        type: 'harsh_brake',
        severity: 4,
        at: carded.occurredAt,
      },
    ]);

    /// The same key again: the insert does nothing, so the console is not told a second time about
    /// something it already drew.
    heard.length = 0;
    await send([carded]);
    expect(heard.filter((s) => s.kind === 'alarm')).toEqual([]);
  } finally {
    off();
  }
});

it('cards a pinned type at its level whatever the camera said, and refuses a level it does not know', async () => {
  expect(
    (
      await setIntake({
        types: [],
        minSeverity: 5,
        defaultAssigneeId: null,
        levels: { phone_use: 'loudest' },
      })
    ).status,
  ).toBe(400);
  const pinned = {
    types: [],
    minSeverity: 5,
    defaultAssigneeId: null,
    levels: { phone_use: 'critical', lens_blocked: 'low' },
  };
  expect((await setIntake(pinned)).status).toBe(200);

  const call = alarm('phone_use', 1);
  const dirt = alarm('lens_blocked', 9);
  await send([call, dirt]);
  const rows = await db.select().from(event);
  const stored = (key: string) => rows.find((e) => e.key === `${IDENT}:${key}`);
  expect(stored(call.key)).toMatchObject({ onBoard: true, severity: 7 });
  expect(stored(call.key)?.detail).toMatchObject({ cameraSeverity: 1 });
  expect(stored(dirt.key)).toMatchObject({ onBoard: false, severity: 0 });
});
