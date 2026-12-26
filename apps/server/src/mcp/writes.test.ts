import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { z } from 'zod';
import type { StoredDashboard } from '../db/schema.js';

/// The link a tool answers is built from this and never from a request: an MCP call has no origin.
process.env.FS_PUBLIC_HOST = 'https://fleet.example.com';
process.env.FS_CONSOLE_URL = 'https://fleet.example.com';

const { db } = await import('../db/client.js');
const {
  audit,
  eventComment,
  dashboard,
  event,
  media,
  savedReport,
  sdRequest,
  setting,
  shareLink,
  toolCall,
  vehicle,
} = await import('../db/schema.js');
const { env } = await import('../config/env.js');
const { WRITES } = await import('./writes/index.js');
const { READS } = await import('./tools/index.js');

/// A key, as the scope check would have left it: the handlers read its id and its name and nothing
/// else, so the row itself does not have to exist.
const CALLER = {
  key: {
    id: 'key-1',
    name: 'Nightly digest',
    role: 'owner',
    prefix: 'fsk_abcd1234',
    hash: 'h',
    createdBy: '',
    createdAt: new Date(),
    lastUsedAt: null,
    revokedAt: null,
    expiresAt: null,
  },
} as Parameters<(typeof WRITES)['share_clip']['run']>[1];

const NOW = Date.UTC(2026, 2, 2, 12, 0, 0);

const run = async (tool: string, input: Record<string, unknown>, caller = CALLER) => {
  const shape = WRITES[tool] ?? READS[tool];
  if (!shape) throw new Error(`no tool ${tool}`);
  const answer = await shape.run(input, caller);
  return {
    answer,
    data: (answer.structuredContent ?? {}) as Record<string, unknown>,
    err: (answer.structuredContent ?? {}) as { error?: string; code?: string; hint?: string },
  };
};

await db.insert(vehicle).values({
  id: 'veh-1',
  ident: 'cam-1',
  name: 'Van A',
  plate: 'AA-01',
  lastSeenAt: new Date(NOW),
  connected: true,
  cameraSd: 'ok',
});

await db.insert(event).values({
  id: 'ev-1',
  key: 'ev-1',
  ident: 'cam-1',
  vehicleId: 'veh-1',
  type: 'harsh_brake',
  severity: 2,
  occurredAt: new Date(NOW),
  receivedAt: new Date(NOW),
  onBoard: true,
});

await db.insert(media).values({
  id: 'med-1',
  key: 'med-1',
  ident: 'cam-1',
  vehicleId: 'veh-1',
  kind: 'clip',
  source: 'event',
  channel: 1,
  startedAt: new Date(NOW),
  durationMs: 12_000,
  sizeBytes: 1024,
  status: 'ready',
  storageKey: 'med-1.mp4',
});

it('writes a verdict to a card and names the key that did it', async () => {
  const done = await run('review_event', { eventId: 'ev-1', status: 'done', outcome: 'coached' });
  expect(done.answer.isError).toBeUndefined();
  expect(done.data).toMatchObject({
    id: 'ev-1',
    status: 'done',
    outcome: 'coached',
    unit: 'Van A',
  });

  /// The audit row is the point: somebody looking at a card that changed overnight has to be able
  /// to see which key changed it, and a key has no user row to name instead.
  const line = (await db.select().from(audit)).at(-1);
  expect(line).toMatchObject({
    action: 'card.write',
    target: 'ev-1',
    actorName: 'Nightly digest',
    actorKind: 'agent',
  });
  expect(line?.actorId).toBeNull();
  expect(line?.detail).toMatchObject({ keyId: 'key-1', status: 'done' });

  const gone = await run('review_event', { eventId: 'nope', status: 'done' });
  expect(gone.answer.isError).toBe(true);
  expect(gone.err.code).toBe('not_found');
  expect(gone.err.hint).toContain('list_events');

  const nothing = await run('review_event', { eventId: 'ev-1' });
  expect(nothing.answer.isError).toBe(true);
  expect(nothing.err).toMatchObject({ code: 'bad_request', error: 'nothing to change' });
});

it('queues one pull however often a lost reply is retried', async () => {
  const pull = {
    vehicleId: 'veh-1',
    channels: [1, 1, 2],
    from: '2026-03-02T10:00:00.000Z',
    to: '2026-03-02T10:05:00.000Z',
    mode: 'when_online',
    idempotencyKey: 'pull-1',
  };
  const first = await run('request_footage', pull);
  expect(first.answer.isError).toBeUndefined();
  /// The same channel twice is one channel, which is the domain's doing and worth seeing through.
  expect(first.data.channels).toEqual([1, 2]);
  expect(first.data.status).toBe('queued');

  const again = await run('request_footage', pull);
  expect(again.data).toMatchObject({ id: first.data.id, replayed: true });
  expect(await db.select().from(sdRequest)).toHaveLength(1);

  /// A new key for a window already on its way is answered with that pull by the domain itself,
  /// not by the ledger: the same footage is never moved twice over a metered SIM.
  const other = await run('request_footage', { ...pull, idempotencyKey: 'pull-2' });
  expect(other.data).toMatchObject({ id: first.data.id });
  expect(other.data.replayed).toBeUndefined();
  expect(await db.select().from(sdRequest)).toHaveLength(1);

  const loose = await run('request_footage', { ...pull, idempotencyKey: undefined });
  expect(loose.data).toMatchObject({ id: first.data.id });
  expect(loose.data.replayed).toBeUndefined();
  expect(await db.select().from(sdRequest)).toHaveLength(1);

  /// A used key sent with a different window is refused rather than answered off the ledger: a
  /// replay here would report a queued pull for nine hours that nobody ever queued.
  const nine = { ...pull, to: '2026-03-02T19:00:00.000Z' };
  const reused = await run('request_footage', nine);
  expect(reused.answer.isError).toBe(true);
  expect(reused.err.code).toBe('key_reused');
  expect(await db.select().from(sdRequest)).toHaveLength(1);

  /// Under a key of its own the window itself is what refuses, in the domain's own words, and a
  /// refusal is not kept: the same key may be sent again once the call is fixed.
  const refused = await run('request_footage', { ...nine, idempotencyKey: 'pull-3' });
  expect(refused.answer.isError).toBe(true);
  expect(refused.err.error).toBe('5 minutes at the most in one pull');
  expect(await db.select().from(sdRequest)).toHaveLength(1);
  const fixed = await run('request_footage', { ...pull, idempotencyKey: 'pull-3' });
  expect(fixed.answer.isError).toBeUndefined();
  expect(await db.select().from(sdRequest)).toHaveLength(1);
});

it('answers a link on the public host, and the password only to the first call', async () => {
  const made = await run('share_clip', { mediaId: 'med-1', days: 3, idempotencyKey: 'share-1' });
  expect(made.answer.isError).toBeUndefined();
  expect(made.data.url).toMatch(/^https:\/\/fleet\.example\.com\/share\/[\w-]+$/);
  expect(typeof made.data.password).toBe('string');
  expect(made.data.days).toBe(3);

  /// A retry gets the link back and no password: it was shown once and stored as a hash, so there
  /// is nothing to look up. The ledger must not become the place a password is kept either.
  const again = await run('share_clip', { mediaId: 'med-1', days: 3, idempotencyKey: 'share-1' });
  expect(again.data).toMatchObject({ id: made.data.id, replayed: true, password: null });
  expect(again.data.passwordShownOnce).toBe(true);
  expect(JSON.stringify(again.data)).not.toContain(String(made.data.password));
  expect(await db.select().from(shareLink)).toHaveLength(1);

  /// And the link itself never carries bytes: the token is a URL, not a clip.
  expect(JSON.stringify(made.data)).not.toContain('sizeBytes');

  const gone = await run('share_clip', { mediaId: 'med-404' });
  expect(gone.err.code).toBe('not_found');
  const long = await run('share_clip', { mediaId: 'med-1', days: 400 });
  expect(long.err.error).toBe('a link lasts between 1 and 30 days');
});

it('keeps a refused write out of the ledger and a saved one in it', async () => {
  const empty = await run('save_report', { name: '  ', idempotencyKey: 'rep-1' });
  expect(empty.answer.isError).toBe(true);
  expect(empty.err.error).toBe('a name');

  /// The same key again, now with a name: a refusal is not an outcome, so the key is still free.
  const MILEAGE = {
    source: 'trips',
    groupBy: [{ field: 'unitId' }],
    metrics: [{ field: 'distanceKm', agg: 'sum' }],
  };
  const kept = await run('save_report', {
    name: 'Mileage, last week',
    spec: MILEAGE,
    idempotencyKey: 'rep-1',
  });
  expect(kept.data.replayed).toBeUndefined();
  expect(kept.data.name).toBe('Mileage, last week');

  const twice = await run('save_report', {
    name: 'Mileage, last week',
    spec: MILEAGE,
    idempotencyKey: 'rep-1',
  });
  expect(twice.data).toMatchObject({ id: kept.data.id, replayed: true });
  /// The three starter templates, and the one saved here, once.
  expect(await db.select().from(savedReport)).toHaveLength(4);

  const line = (await db.select().from(audit)).at(-1);
  expect(line).toMatchObject({ action: 'report.save', actorName: 'Nightly digest' });
});

it('runs a saved report or a spec, and says why one will not run', async () => {
  const DAY = { from: '2026-03-02', to: '2026-03-02' };
  const bad = await run('run_report', { reportId: 'nope', ...DAY });
  expect(bad.answer.isError).toBe(true);
  expect(bad.err.code).toBe('bad_request');
  expect(bad.err.hint).toContain('list_saved_reports');

  const starter = await run('run_report', { reportId: 'trips', ...DAY });
  expect(starter.answer.isError).toBeUndefined();
  expect((starter.data.columns as unknown[]).length).toBeGreaterThan(0);

  /// A spec is the other half of the same tool: one question, two ways of asking it.
  const spec = await run('run_report', {
    spec: { source: 'units', columns: ['unit', 'plate'] },
    ...DAY,
    unitIds: ['veh-1'],
  });
  expect(spec.answer.isError).toBeUndefined();
  expect((spec.data.rows as { unit?: string }[]).map((row) => row.unit)).toEqual(['Van A']);

  /// A spec's limit cuts the rows, never the count: `total` says how many matched.
  const { eq } = await import('drizzle-orm');
  await db.insert(vehicle).values({ id: 'veh-limit', ident: 'cam-limit', name: 'Van B' });
  const limited = await run('run_report', {
    spec: { source: 'units', columns: ['unit'], limit: 1 },
    ...DAY,
  });
  expect((limited.data.rows as unknown[]).length).toBe(1);
  expect(limited.data.total).toBe(2);
  await db.delete(vehicle).where(eq(vehicle.id, 'veh-limit'));

  /// It writes `lastRunAt`, which is why it is not advertised as a read — and the write is what is
  /// asserted here, not the annotation: a tool that quietly stopped stamping would otherwise leave
  /// this suite green, with the console's "last run" frozen and nobody the wiser.
  const saved = await run('save_report', {
    name: 'Units',
    spec: { source: 'units', columns: ['unit'] },
  });
  const row = async () =>
    (await db.select().from(savedReport)).find((one) => one.id === saved.data.id);
  expect((await row())?.lastRunAt).toBeNull();
  await run('run_report', { reportId: saved.data.id, ...DAY });
  expect((await row())?.lastRunAt).toBeInstanceOf(Date);

  /// And so is the pair of hints: a call that moves a timestamp is neither read-only nor repeatable.
  expect(WRITES.run_report?.annotations.idempotentHint).toBe(false);
});

it('refuses a driver-grouped report to an API key directly, in storage and in listings', async () => {
  const question = {
    source: 'events',
    groupBy: [{ field: 'driverId' }],
    metrics: [{ field: 'events', agg: 'sum' }],
  };
  const window = { from: '2026-03-02', to: '2026-03-02' };
  const direct = await run('run_report', { spec: question, ...window });
  expect(direct.answer.isError).toBe(true);
  expect(direct.err).toMatchObject({
    code: 'bad_request',
    error: 'Driver selection needs drivers.read.',
  });

  const made = await run('save_report', { name: 'Driver activity', spec: question }, { key: null });
  expect(made.answer.isError).toBeUndefined();
  const listed = await run('list_saved_reports', {});
  expect(listed.data.rows as { id?: unknown }[]).not.toContainEqual(
    expect.objectContaining({ id: made.data.id }),
  );
  const stored = await run('run_report', { reportId: made.data.id, ...window });
  expect(stored.answer.isError).toBe(true);
  expect(stored.err.error).toBe('Driver selection needs drivers.read.');
  const owner = await run('run_report', { reportId: made.data.id, ...window }, { key: null });
  expect(owner.answer.isError).toBeUndefined();
});

it('renames a saved report or replaces its spec, and refuses an id it does not have', async () => {
  const made = await run('save_report', { name: 'Before', spec: { source: 'units' } });
  const id = String(made.data.id);
  const renamed = await run('update_saved_report', {
    reportId: id,
    name: 'After',
    spec: { source: 'units', columns: ['unit'] },
  });
  expect(renamed.data).toMatchObject({ id, name: 'After', spec: { columns: ['unit'] } });
  expect(await lastAudit()).toMatchObject({ action: 'report.save', target: id });

  const bad = await run('update_saved_report', { reportId: id, spec: { source: 'fuel' } });
  expect(bad.err.code).toBe('bad_request');
  const before = await lastAudit();
  const empty = await run('update_saved_report', { reportId: id });
  expect(empty.err).toMatchObject({ code: 'bad_request', error: 'nothing to change' });
  expect(await lastAudit()).toEqual(before);
  const gone = await run('update_saved_report', { reportId: 'nope', name: 'x' });
  expect(gone.err.code).toBe('not_found');
  expect(gone.err.hint).toContain('list_saved_reports');
});

it("takes the install's own sharing policy, both the length and who may", async () => {
  const policy = async (value: unknown) =>
    await db
      .insert(setting)
      .values({ key: 'sharing', value, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [setting.orgId, setting.key],
        set: { value, updatedAt: new Date() },
      });

  /// A link made with no `days` lasts as long as Settings says, not as long as the domain's own
  /// constant: an owner who shortened every link would otherwise find the tools ignoring it.
  await policy({ defaultExpiryDays: 2, whoMayShare: ['owner', 'operator'] });
  const short = await run('share_clip', { mediaId: 'med-1' });
  expect(short.data.days).toBe(2);

  /// And sharing turned off is turned off for a key too, whatever role it carries: `rbac` says the
  /// role may, this says the install does not.
  await policy({ defaultExpiryDays: 2, whoMayShare: [] });
  const refused = await run('share_clip', { mediaId: 'med-1' });
  expect(refused.answer.isError).toBe(true);
  expect(refused.err).toMatchObject({ code: 'not_allowed' });
  expect(refused.err.error).toBe('this install does not let an owner share a clip');
});

/// A screen an agent saved, read back and answered. The one event in this file is on 2026-03-02,
/// so a window the screen carries and a window the caller overrides answer different numbers —
/// which is the whole point of the parameter bar being on top of the screen.
const SCREEN = {
  parameters: { from: '2026-03-01', to: '2026-03-07' },
  widgets: [
    {
      id: 'w1',
      title: 'Alarms a day',
      layout: { x: 0, y: 0, w: 6, h: 4 },
      query: {
        source: 'events',
        window: { from: '2026-03-01', to: '2026-03-07' },
        groupBy: [{ field: 'at', granularity: 'day' }],
        metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
      },
      view: { kind: 'line', field: 'events' },
    },
    { id: 'w2', layout: { x: 6, y: 0, w: 6, h: 4 }, view: { kind: 'text', text: 'Read me' } },
  ],
};

it('saves a dashboard, lists it and answers every widget on it', async () => {
  const made = await run('save_dashboard', { name: 'Week', definition: SCREEN });
  expect(made.answer.isError).toBeUndefined();
  expect(made.data).toMatchObject({
    name: 'Week',
    cards: 2,
    url: `https://fleet.example.com/dashboards/${String(made.data.id)}`,
  });
  const id = String(made.data.id);

  const listed = await run('list_dashboards', {});
  expect(listed.data.total).toBe(1);
  expect((listed.data.rows as { id: string; cards: number }[])[0]).toMatchObject({
    id,
    cards: 2,
  });
  for (const row of listed.data.rows as Record<string, unknown>[]) {
    expect(row).not.toHaveProperty('definition');
  }

  const whole = await run('list_dashboards', { dashboardId: id });
  expect(whole.answer.isError).toBeUndefined();
  expect(whole.data).toMatchObject({ id, name: 'Week', cards: 2, version: 1 });
  expect(typeof whole.data.updatedAt).toBe('string');
  expect(whole.data.definition).toMatchObject({
    parameters: SCREEN.parameters,
    cards: expect.arrayContaining([
      expect.objectContaining({ key: 'w1' }),
      expect.objectContaining({ key: 'w2' }),
    ]),
  });
  expect((await run('list_dashboards', { dashboardId: 'nope' })).err.code).toBe('not_found');

  const ran = await run('run_dashboard', { dashboardId: id });
  const widgets = ran.data.widgets as {
    id: string;
    answer?: { rows: unknown[] };
    error?: string;
  }[];
  expect(widgets).toHaveLength(2);
  expect(widgets[0]?.answer?.rows).toHaveLength(1);
  /// A note has nothing to ask, so it comes back with neither an answer nor a refusal.
  expect(widgets[1]).toMatchObject({ id: 'w2', view: { kind: 'text', text: 'Read me' } });
  expect(widgets[1]).not.toHaveProperty('answer');
  expect(widgets[1]).not.toHaveProperty('error');

  /// The override reaches past the window the screen was saved with: March holds the one event,
  /// April holds none, and the widget still answers rather than refusing.
  const april = await run('run_dashboard', {
    dashboardId: id,
    from: '2026-04-01',
    to: '2026-04-07',
  });
  const first = (april.data.widgets as { answer?: { rows: unknown[] } }[])[0];
  expect(first?.answer?.rows).toHaveLength(0);

  const one = await run('run_dashboard', { dashboardId: id, widgetId: 'w2' });
  expect(one.data.widgets).toHaveLength(1);
  expect((await run('run_dashboard', { dashboardId: id, widgetId: 'w9' })).err.code).toBe(
    'bad_request',
  );
  expect((await run('run_dashboard', { dashboardId: 'nope' })).err.code).toBe('not_found');
});

it('refuses a personal card to an API key, including one whose role is owner', async () => {
  const made = await run('save_dashboard', {
    name: 'Personal',
    definition: {
      ...SCREEN,
      widgets: [
        { ...SCREEN.widgets[0], query: { ...SCREEN.widgets[0]?.query, driverIds: ['d1'] } },
      ],
    },
  });
  const ran = await run('run_dashboard', { dashboardId: made.data.id });
  expect(ran.data.widgets).toMatchObject([{ error: 'Driver selection needs drivers.read.' }]);
});

it('refuses a driver-grouped saved dashboard without an explicit selector', async () => {
  const made = await run(
    'save_dashboard',
    {
      name: 'Grouped by driver',
      definition: {
        ...SCREEN,
        widgets: [
          {
            ...SCREEN.widgets[0],
            query: { ...SCREEN.widgets[0]?.query, groupBy: [{ field: 'driverName' }] },
          },
        ],
      },
    },
    { key: null },
  );
  expect(made.answer.isError).toBeUndefined();
  const ran = await run('run_dashboard', { dashboardId: made.data.id });
  expect(ran.data.widgets).toMatchObject([{ error: 'Driver selection needs drivers.read.' }]);
});

it('refuses a mixed legacy filter before an API key can save or run the screen', async () => {
  const mixed = {
    all: [{ field: 'unitId', op: '!=', value: '__none__' }],
    any: [{ field: 'driverId', op: '!=', value: '__none__' }],
  };
  const made = await run('save_dashboard', {
    name: 'Legacy personal field',
    definition: {
      ...SCREEN,
      widgets: [{ ...SCREEN.widgets[0], query: { ...SCREEN.widgets[0]?.query, filter: [mixed] } }],
    },
  });
  expect(made.answer.isError).toBe(true);
  expect(made.err.code).toBe('invalid');
  expect(made.err.error).toContain('one branch kind');
});

it('refuses legacy driver-group aliases on a saved dashboard to an API key', async () => {
  for (const alias of ['driver', 'driverGroup']) {
    const made = await run(
      'save_dashboard',
      {
        name: 'Legacy personal grouping',
        definition: {
          ...SCREEN,
          widgets: [
            { ...SCREEN.widgets[0], query: { ...SCREEN.widgets[0]?.query, groupBy: [alias] } },
          ],
        },
      },
      { key: null },
    );
    expect(made.answer.isError).toBeUndefined();
    const ran = await run('run_dashboard', { dashboardId: made.data.id });
    expect(ran.data.widgets).toMatchObject([{ error: 'Driver selection needs drivers.read.' }]);
  }
});

it('refuses historical raw leaf-branch widgets on every API-key dashboard run', async () => {
  const leaf = { field: 'unitId', op: '=', value: '__none__' };
  const made = await run('save_dashboard', { name: 'Legacy raw conditions', definition: SCREEN });
  const widget = SCREEN.widgets[0]!;
  const dashboardId = String(made.data.id);
  // This stored JSON predates the strict contract, which now excludes leaf-and-branch nodes.
  await db
    .update(dashboard)
    .set({
      definition: {
        ...SCREEN,
        widgets: [
          {
            ...widget,
            query: {
              source: 'events',
              window: SCREEN.parameters,
              filter: [{ ...leaf, all: [{ field: 'driverId', op: '=', value: 'd1' }] }],
            },
          },
          {
            ...widget,
            id: 'personal-filtered-measure',
            query: {
              source: 'events',
              window: SCREEN.parameters,
              metrics: [
                {
                  field: 'events',
                  agg: 'sum',
                  as: 'events',
                  where: [{ ...leaf, any: [{ field: 'driverName', op: '=', value: 'A driver' }] }],
                },
              ],
            },
          },
        ],
      } as StoredDashboard,
    })
    .where(eq(dashboard.id, dashboardId));
  const ran = await run('run_dashboard', { dashboardId });
  expect(ran.answer.isError).toBeUndefined();
  expect(ran.data.widgets).toMatchObject([
    { error: 'a condition cannot also hold a filter branch' },
    { error: 'a condition cannot also hold a filter branch' },
  ]);
  expect(ran.data.widgets).not.toEqual([
    expect.objectContaining({ answer: expect.anything() }),
    expect.objectContaining({ answer: expect.anything() }),
  ]);
});

it('round-trips a screen definition straight into update_dashboard', async () => {
  const made = await run('save_dashboard', { name: 'Original', definition: SCREEN });
  const id = String(made.data.id);
  const read = await run('list_dashboards', { dashboardId: id });
  const definition = read.data.definition as Record<string, unknown>;

  const changed = await run('update_dashboard', {
    dashboardId: id,
    version: read.data.version as number,
    definition,
  });
  expect(changed.answer.isError).toBeUndefined();
  expect(changed.data).toMatchObject({
    id,
    cards: 2,
    version: 2,
    url: `https://fleet.example.com/dashboards/${id}`,
  });
  await run('delete_dashboard', { dashboardId: id });
});

it('answers a screen path and hint when FS_CONSOLE_URL is unset', async () => {
  const set = env as { consoleUrl: string };
  const before = set.consoleUrl;
  set.consoleUrl = '';
  try {
    const made = await run('save_dashboard', { name: 'No origin', definition: SCREEN });
    const id = String(made.data.id);
    expect(made.data).toMatchObject({
      url: `/dashboards/${id}`,
      hint: expect.stringContaining('FS_CONSOLE_URL'),
    });
    const changed = await run('update_dashboard', {
      dashboardId: id,
      version: 1,
      name: 'Still no origin',
    });
    expect(changed.data).toMatchObject({
      url: `/dashboards/${id}`,
      hint: expect.stringContaining('FS_CONSOLE_URL'),
    });
    await run('delete_dashboard', { dashboardId: id });
  } finally {
    set.consoleUrl = before;
  }
});

it('refuses a screen whose widget asks something the compiler cannot answer', async () => {
  const bad = await run('save_dashboard', {
    name: 'Bad',
    definition: { widgets: [{ ...SCREEN.widgets[0], query: { source: 'nope' } }] },
  });
  expect(bad.err.code).toBe('invalid');
  expect(bad.err.error).toBe(
    'widgets[0].query.source: expected one of trips, events, media, units, health, zoneVisits, stops',
  );
  expect(bad.err.hint).toContain("describe_schema({ of: 'report' })");
  expect(bad.err.hint).toContain("describe_schema({ of: 'dashboard' })");
});

it('names the wrong layout or key in a refused definition, on save and update', async () => {
  const wide = await run('save_dashboard', {
    name: 'Wide',
    definition: {
      widgets: [{ ...SCREEN.widgets[0], layout: { x: 0, y: 0, w: 13, h: 4 } }],
    },
  });
  expect(wide.err.code).toBe('invalid');
  expect(wide.err.error).toBe('widgets[0].layout.w: expected a number at most 12');
  expect(wide.err.hint).toContain("describe_schema({ of: 'dashboard' })");

  const made = await run('save_dashboard', { name: 'Good', definition: SCREEN });
  const id = String(made.data.id);
  const bad = await run('update_dashboard', {
    dashboardId: id,
    version: made.data.version as number,
    definition: {
      widgets: [{ ...SCREEN.widgets[0], spec: SCREEN.widgets[0]?.query }],
    },
  });
  expect(bad.err.code).toBe('invalid');
  expect(bad.err.error).toBe(
    'widgets[0].spec: not accepted here; expected one of id, title, layout, query, view',
  );
  expect(bad.err.hint).toContain("describe_schema({ of: 'dashboard' })");
  await run('delete_dashboard', { dashboardId: id });
});

it('replays a saved dashboard under the same idempotency key', async () => {
  const key = { name: 'Once', definition: SCREEN, idempotencyKey: 'k-1' };
  const first = await run('save_dashboard', key);
  const again = await run('save_dashboard', key);
  expect(again.data.id).toBe(first.data.id);
  expect(again.data.replayed).toBe(true);
});

it('leaves no pull and no receipt behind when the audit row cannot be written', async () => {
  const { sql } = await import('drizzle-orm');
  const pulls = async () => (await db.select().from(sdRequest)).length;
  const receipts = async () => (await db.select().from(toolCall)).length;
  const before = { pulls: await pulls(), receipts: await receipts() };

  // Schema changes are the owner's, not the role queries run as.
  const { asOwner } = await import('../db/org.js');
  await asOwner(async () => {
    await db.execute(
      sql`create function audit_down() returns trigger language plpgsql as $$ begin raise exception 'audit down'; end $$`,
    );
    await db.execute(
      sql`create trigger audit_down before insert on audit for each row execute function audit_down()`,
    );
  });
  try {
    await expect(
      run('request_footage', {
        vehicleId: 'veh-1',
        channels: [1],
        from: '2026-03-02T11:00:00.000Z',
        to: '2026-03-02T11:05:00.000Z',
        mode: 'when_online',
        idempotencyKey: 'pull-down',
      }),
    ).rejects.toMatchObject({ cause: { message: 'audit down' } });
  } finally {
    await asOwner(async () => {
      await db.execute(sql`drop trigger audit_down on audit`);
      await db.execute(sql`drop function audit_down()`);
    });
  }

  expect({ pulls: await pulls(), receipts: await receipts() }).toEqual(before);
});

/// The last audit row, which is what every write here has to leave behind with the key on it.
const lastAudit = async () => (await db.select().from(audit)).at(-1);

it("adds a line to a card's thread, and says two retries are two lines unless keyed", async () => {
  const before = (await db.select().from(eventComment)).length;
  const first = await run('comment_on_event', {
    eventId: 'ev-1',
    text: 'Driver coached.',
    idempotencyKey: 'c-1',
  });
  expect(first.answer.isError).toBeUndefined();
  expect(first.data).toMatchObject({ eventId: 'ev-1', authorName: 'Nightly digest (key)' });
  expect(await lastAudit()).toMatchObject({ action: 'card.write', target: 'ev-1' });
  expect((await lastAudit())?.detail).toMatchObject({ keyId: 'key-1' });

  /// The thread is append-only, so the key is the only thing between a lost reply and a thread
  /// that says the same thing twice.
  const again = await run('comment_on_event', {
    eventId: 'ev-1',
    text: 'Driver coached.',
    idempotencyKey: 'c-1',
  });
  expect(again.data.replayed).toBe(true);
  expect(await db.select().from(eventComment)).toHaveLength(before + 1);

  const empty = await run('comment_on_event', { eventId: 'ev-1', text: '   ' });
  expect(empty.err).toMatchObject({ code: 'bad_request' });

  const gone = await run('comment_on_event', { eventId: 'nope', text: 'Hello' });
  expect(gone.err.code).toBe('not_found');
  expect(gone.err.hint).toContain('list_events');
});

it('drops a saved question, once, and refuses an id that is already gone', async () => {
  const made = await run('save_report', { name: 'Drop me', spec: { source: 'units' } });
  const id = String(made.data.id);

  const dropped = await run('delete_saved_report', { reportId: id });
  expect(dropped.answer.isError).toBeUndefined();
  expect(await lastAudit()).toMatchObject({ action: 'report.save', target: id });
  expect((await lastAudit())?.detail).toMatchObject({ keyId: 'key-1', report: 'deleted' });
  expect((await db.select().from(savedReport)).some((row) => row.id === id)).toBe(false);

  const twice = await run('delete_saved_report', { reportId: id });
  expect(twice.err.code).toBe('not_found');
  expect(twice.err.hint).toContain('list_saved_reports');
});

it('renames a screen, replaces its cards, and drops it', async () => {
  const made = await run('save_dashboard', { name: 'Changing', definition: SCREEN });
  expect(made.data.version).toBe(1);
  const id = String(made.data.id);

  const renamed = await run('update_dashboard', { dashboardId: id, version: 1, name: 'Renamed' });
  expect(renamed.data).toMatchObject({
    id,
    name: 'Renamed',
    version: 2,
    url: `https://fleet.example.com/dashboards/${id}`,
  });

  /// Two saves from the same version: the second is refused and says which version to read again.
  const stale = await run('update_dashboard', { dashboardId: id, version: 1, name: 'Lost' });
  expect(stale.err.code).toBe('conflict');
  expect(stale.err.hint).toContain('list_dashboards');
  const listed = await run('list_dashboards', {});
  expect(
    (listed.data.rows as { id: string; name: string; version: number }[]).find(
      (one) => one.id === id,
    ),
  ).toMatchObject({ name: 'Renamed', version: 2 });

  /// A definition replaces the widgets rather than merging into them: a screen somebody rebuilt
  /// with one widget has one widget, not three.
  const trimmed = await run('update_dashboard', {
    dashboardId: id,
    version: 2,
    definition: { ...SCREEN, widgets: [SCREEN.widgets[1]] },
  });
  expect(trimmed.data).toMatchObject({ cards: 1, version: 3 });

  const nothing = await run('update_dashboard', { dashboardId: id, version: 3 });
  expect(nothing.err).toMatchObject({ code: 'bad_request', error: 'nothing to change' });
  expect(
    (await run('update_dashboard', { dashboardId: 'nope', version: 1, name: 'x' })).err.code,
  ).toBe('not_found');

  const dropped = await run('delete_dashboard', { dashboardId: id });
  expect(dropped.answer.isError).toBeUndefined();
  expect((await lastAudit())?.detail).toMatchObject({ keyId: 'key-1', dashboard: 'deleted' });
  expect((await db.select().from(dashboard)).some((row) => row.id === id)).toBe(false);
  expect((await run('delete_dashboard', { dashboardId: id })).err.code).toBe('not_found');
});

it('registers a unit against one ident, changes it, and leaves its clips behind when it goes', async () => {
  const made = await run('add_unit', {
    name: 'Van Z',
    ident: 'cam-z',
    plate: 'ZZ-09',
    idempotencyKey: 'u-1',
  });
  expect(made.answer.isError).toBeUndefined();
  const id = String(made.data.id);
  expect(await lastAudit()).toMatchObject({ action: 'settings.write', target: id });
  expect((await lastAudit())?.detail).toMatchObject({ keyId: 'key-1' });

  /// One device, one unit: the second call with the same ident is refused rather than doubled, and
  /// the key is what makes a retry of the first one free.
  const retried = await run('add_unit', {
    name: 'Van Z',
    ident: 'cam-z',
    plate: 'ZZ-09',
    idempotencyKey: 'u-1',
  });
  expect(retried.data.replayed).toBe(true);
  const clash = await run('add_unit', { name: 'Another', ident: 'cam-z' });
  expect(clash.answer.isError).toBe(true);

  const changed = await run('update_unit', {
    unitId: id,
    plate: 'ZZ-10',
    vin: ' wvwzzz1kz ',
    icon: 'tractor',
    color: 'red',
  });
  expect(changed.data).toMatchObject({
    plate: 'ZZ-10',
    vin: 'WVWZZZ1KZ',
    icon: 'tractor',
    color: 'red',
  });
  expect((await lastAudit())?.detail).toMatchObject({ fields: ['plate', 'vin', 'icon', 'color'] });
  expect((await run('update_unit', { unitId: id, icon: 'boat' })).answer.isError).toBe(true);
  expect((await run('update_unit', { unitId: 'nope', plate: 'x' })).err.code).toBe('not_found');
  /// A trip the tool's own schema lets through, so the refusal is the one that carries the hint.
  for (const trip of [{ wheels: 4 }, { movingKmh: 0 }]) {
    const input = { unitId: id, trip };
    expect(z.object(WRITES.update_unit?.input ?? {}).safeParse(input).success).toBe(true);
    const refused = (await run('update_unit', input)).err;
    expect(refused).toMatchObject({ code: 'bad_request' });
    expect(refused.error).toMatch(/^trip\./);
    expect(refused.hint).toContain('get_unit');
  }
  const tripped = await run('update_unit', { unitId: id, trip: { gapMinutes: 5 } });
  expect(tripped.answer.isError).toBeUndefined();
  expect((await lastAudit())?.detail).toMatchObject({ trip: { gapMinutes: 5 } });

  const gone = await run('remove_unit', { unitId: id });
  expect(gone.answer.isError).toBeUndefined();
  /// The clips stay, unclaimed under the ident the camera reports: the answer says so, because an
  /// agent that read "removed" would otherwise tell somebody the footage went with it.
  expect(gone.answer.content[0]?.text).toContain('unclaimed');
  expect(gone.data).toMatchObject({ ident: 'cam-z' });
  expect((await db.select().from(vehicle)).some((row) => row.id === id)).toBe(false);
  expect((await run('remove_unit', { unitId: id })).err.code).toBe('not_found');
});

it('offers no letter texts to update and answers none from the settings', async () => {
  expect(Object.hasOwn(WRITES.update_settings!.input, 'letters')).toBe(false);
  const answer = await READS.get_settings!.run({}, CALLER);
  expect(answer.structuredContent).not.toHaveProperty('letters');
});

it('changes the install, field by field, and refuses a change nobody asked for', async () => {
  const changed = await run('update_settings', { fleetName: 'Night fleet' });
  expect(changed.answer.isError).toBeUndefined();
  expect(changed.data).toMatchObject({ fleetName: 'Night fleet' });
  /// The audit row names the fields rather than the whole document: retention decides what tonight
  /// deletes, so somebody reading the log has to see that it moved.
  expect(await lastAudit()).toMatchObject({ action: 'settings.write', target: 'settings' });
  expect((await lastAudit())?.detail).toMatchObject({
    keyId: 'key-1',
    fields: ['fleetName'],
  });

  const same = await run('update_settings', { fleetName: 'Night fleet' });
  expect(same.answer.isError).toBeUndefined();
  expect(same.answer.content).toEqual([{ type: 'text', text: 'Nothing changed.' }]);
  expect((await lastAudit())?.detail).toMatchObject({ fields: ['fleetName'] });

  const nothing = await run('update_settings', {});
  expect(nothing.err).toMatchObject({ code: 'bad_request' });
  const flagOnly = await run('update_settings', { dryRun: false });
  expect(flagOnly.err).toMatchObject({ code: 'bad_request', error: 'nothing to change' });

  const bad = await run('update_settings', { timezone: 'Mars/Olympus' });
  expect(bad.answer.isError).toBe(true);
  expect(bad.err.hint).toContain('get_settings');
});

it('makes a unit group, refills it, refuses a taken name, and drops it with its units still there', async () => {
  const made = await run('save_unit_group', { name: 'Vans', unitIds: ['veh-1'] });
  expect(made.data).toMatchObject({ name: 'Vans', unitIds: ['veh-1'] });
  const id = String(made.data.id);

  expect((await run('save_unit_group', { name: 'vans' })).err.code).toBe('bad_request');
  expect((await run('save_unit_group', { groupId: 'nope', name: 'X' })).err.code).toBe('not_found');
  const emptied = await run('save_unit_group', { groupId: id, unitIds: [] });
  expect(emptied.data).toMatchObject({ id, name: 'Vans', unitIds: [] });

  const listed = await READS.list_unit_groups!.run({}, CALLER);
  expect((listed.structuredContent as { rows: unknown[] }).rows).toHaveLength(1);

  expect((await run('delete_unit_group', { groupId: id })).data).toEqual({ id, name: 'Vans' });
  expect((await run('delete_unit_group', { groupId: id })).err.code).toBe('not_found');
  expect((await db.select().from(vehicle)).some((one) => one.id === 'veh-1')).toBe(true);

  const rows = await db.select().from(audit);
  const actions = rows.map((row) => row.action).filter((one) => one.startsWith('unit-groups.'));
  expect(actions).toEqual(['unit-groups.create', 'unit-groups.update', 'unit-groups.delete']);
  expect(rows.find((row) => row.action === 'unit-groups.create')?.actorName).toBe('Nightly digest');
});

it('imports units from a list: a dry run writes nothing, the write audits each unit', async () => {
  const rows = [
    { ident: 'cam-i1', plate: 'IM-1', group: 'Imported' },
    { ident: 'cam-i2', cameraChannels: 99 },
  ];
  const dry = await run('import_units', { rows, dryRun: true });
  expect(dry.answer.isError).toBeUndefined();
  expect(dry.data).toMatchObject({ applied: false, newGroups: ['Imported'] });
  expect((dry.data.lines as { outcome: string }[]).map((l) => l.outcome)).toEqual(['add', 'error']);
  expect((await db.select().from(vehicle)).some((v) => v.ident === 'cam-i1')).toBe(false);

  const done = await run('import_units', { rows, idempotencyKey: 'imp-1' });
  const [line] = done.data.lines as { unitId: string }[];
  expect(await lastAudit()).toMatchObject({ action: 'settings.write', target: line?.unitId });
  expect((await lastAudit())?.detail).toMatchObject({
    keyId: 'key-1',
    via: 'import',
    unit: 'added',
  });
  expect((await run('import_units', { rows: [] })).err.code).toBe('bad_request');
});

it('tells a caller that retries a removal that the thing may already be gone', async () => {
  const idempotent = [
    ['remove_unit', { unitId: 'nope' }],
    ['delete_saved_report', { reportId: 'nope' }],
    ['delete_dashboard', { dashboardId: 'nope' }],
    ['delete_unit_group', { groupId: 'nope' }],
  ] as const;
  for (const [tool, input] of idempotent) {
    const { err } = await run(tool, input);
    expect(err.code, tool).toBe('not_found');
    expect(err.hint, tool).toMatch(/already/);
  }
});

it('takes 0 cameras as none, and gives a tracker none', async () => {
  const none = await run('add_unit', { name: 'No camera', ident: 'cam-zero', cameraChannels: 0 });
  expect(none.data.cameraChannels).toBeNull();
  const ident = '356789012345111';
  const tracker = await run('add_unit', { name: 'Tracker', ident, protocol: 'teltonika' });
  expect(tracker.data.cameraChannels).toBeNull();
  const rows = [
    { ident: 'cam-zero-2', cameraChannels: 0 },
    { ident: '356789012345112', protocol: 'teltonika' },
  ];
  await run('import_units', { rows });
  const stored = await db.select().from(vehicle);
  for (const row of rows)
    expect(stored.find((unit) => unit.ident === row.ident)?.cameraChannels, row.ident).toBeNull();
});
