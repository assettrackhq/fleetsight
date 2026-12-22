// Whatever was stored under `camera_obstructed` reads as `lens_blocked` once the migration has run,
// in the trash and in a queue row's owed moments too, a name held both ways keeps one, and only the
// records an alert graded take its mark.
import { readFileSync } from 'node:fs';
import type { AlertAction } from '@routly/contract';
import { eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const schema = await import('../db/schema.js');
const { alert, alertAction, alertFiring, batchQueue, dashboard, dashboardShare, event } = schema;
const { savedReport, setting, trash, user, vehicle } = schema;
const { jobs } = await import('../ports/index.js');
const { deleteAlert } = await import('./alerts/index.js');
const { INTAKE } = await import('./ingest/index.js');
const { restoreFromTrash } = await import('./trash/index.js');

const OLD = 'camera_obstructed';
const NEW = 'lens_blocked';
const AT = new Date('2026-12-01T08:00:00Z');
const TASK: AlertAction = { kind: 'task', assignee: null, note: '' };

const record = (id: string, more: Partial<typeof event.$inferInsert> = {}) => ({
  id,
  key: id,
  ident: 'cl-cam',
  type: 'fatigue',
  occurredAt: AT,
  receivedAt: AT,
  onBoard: false,
  ...more,
});
const rule = (id: string, types: string[]): typeof alert.$inferInsert => ({
  id,
  name: id,
  enabled: true,
  level: 'high',
  units: { unitIds: ['cl-unit'], groupIds: [] },
  trigger: { kind: 'event', types },
  filters: [],
  timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null },
  edges: ['start'],
  actions: [TASK],
  triggerEditedAt: new Date('2026-11-01T00:00:00Z'),
});
const firing = (id: string, alertId: string, trigger: Record<string, unknown>) => ({
  id,
  alertId,
  alertName: alertId,
  level: 'high' as const,
  unitName: 'Van',
  key: id,
  at: AT,
  edge: 'start' as const,
  trigger,
  status: 'fired' as const,
});
const spec = (value: unknown, inner: string) => ({
  source: 'events',
  filter: [{ any: [{ field: 'type', op: Array.isArray(value) ? 'in' : '=', value }] }],
  metrics: [{ field: 'id', agg: 'count', where: [{ field: 'type', op: '=', value: inner }] }],
});
const cards = (types: string[]) => ({
  cards: [{ key: 'c', w: 6, h: 4, config: { data: 'events', only: { type: types } } }],
});
const wants = (types: string[], mutes: [string | null, string | null][]) => ({
  types,
  mutes: mutes.map(([unitId, type]) => ({ unitId, type, until: null })),
});

async function migrate() {
  const file = new URL('../../drizzle/0049_covered_lens.sql', import.meta.url);
  await db.transaction(async (tx) => {
    for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
      await tx.execute(sql.raw(statement));
  });
}

it('moves every stored camera_obstructed onto lens_blocked', async () => {
  await db.insert(vehicle).values({ id: 'cl-unit', ident: 'cl-cam', name: 'Van' });
  await db
    .insert(event)
    .values([
      record('cl-old', { type: OLD, severity: 3 }),
      record('cl-owed', { type: OLD, vehicleId: 'cl-unit' }),
      record('cl-other'),
      record('cl-by-alert', { type: 'alert', source: 'alert', onBoard: true }),
      record('cl-replaced', { onBoard: true, detail: { cameraSeverity: 3, alarmLevel: 1 } }),
      record('cl-named', { onBoard: true, severity: 5 }),
      record('cl-footage', { type: 'footage', onBoard: true }),
      record('cl-carded', { onBoard: true, severity: 4 }),
    ]);
  await db
    .insert(alert)
    .values([
      rule('clone', [OLD]),
      rule('clboth', [OLD, 'sos', NEW]),
      rule('clgone', ['sos', OLD]),
    ]);
  await db
    .insert(alertFiring)
    .values([
      firing('cl-f1', 'clone', { type: OLD, eventId: 'cl-named' }),
      firing('cl-f2', 'clone', { type: 'sos' }),
    ]);
  const action = (id: string, kind: 'task' | 'push', index: number, result: object) => ({
    id,
    firingId: 'cl-f1',
    index,
    kind,
    action: TASK,
    status: 'done' as const,
    result: result as Record<string, unknown>,
  });
  await db
    .insert(alertAction)
    .values([
      action('cl-a1', 'task', 0, { eventId: 'cl-named' }),
      action('cl-a2', 'push', 1, { alarm: { type: OLD, severity: 5 }, done: [] }),
    ]);
  await db.insert(setting).values([
    { key: 'letters', value: { sender: 'S', names: { [OLD]: 'Old', [NEW]: 'New', sos: 'Help' } } },
    { key: 'unitViews', value: { views: [{ id: 'v', cards: cards([OLD]).cards }] } },
  ]);
  const person = (id: string, notifying: unknown) => ({
    id,
    email: `${id}@example.com`,
    passwordHash: 'x',
    notifying: notifying as never,
  });
  await db.insert(user).values([
    person(
      'cl-u',
      wants(
        [OLD, 'sos', NEW],
        [
          [null, OLD],
          ['cl-unit', OLD],
          ['cl-unit', NEW],
          ['cl-unit', null],
        ],
      ),
    ),
    person('cl-quiet', null),
  ]);
  await db.insert(savedReport).values([
    { id: 'cl-r1', name: 'One', query: spec(OLD, OLD) as never },
    { id: 'cl-r2', name: 'Many', query: spec([OLD, NEW, 'tow'], NEW) as never },
    { id: 'cl-r3', name: 'Kept', query: { filter: [{ field: 'note', value: OLD }] } as never },
  ]);
  await db
    .insert(dashboard)
    .values({ id: 'cl-board', name: 'Lens', definition: cards([OLD, 'sos']) as never });
  await db.insert(dashboardShare).values({
    id: 'cl-share',
    token: 'cl-token',
    dashboardId: 'cl-board',
    passwordHash: 'x',
    taken: { at: 1, widgets: [spec(OLD, OLD)] },
    over: { filter: [{ field: 'type', op: '=', value: OLD }] },
    expiresAt: AT,
  });
  await deleteAlert('clgone', { id: null, name: 'Tester' } as never);
  const binned = (id: string, kind: string, rows: Record<string, unknown[]>) => ({
    id,
    kind,
    recordId: id,
    label: id,
    rows: rows as never,
    purgeAfter: new Date('2027-12-01T00:00:00Z'),
  });
  await db.insert(trash).values([
    binned('cl-t1', 'dashboard', {
      dashboard: [{ id: 'x', definition: cards([OLD]) }],
      dashboard_share: [{ id: 'y', taken: null, over: { only: { type: [OLD] } } }],
    }),
    binned('cl-t2', 'saved_report', { saved_report: [{ id: 'x', query: spec(OLD, 'sos') }] }),
    binned('cl-t3', 'person', {
      user: [{ id: 'x', notifying: wants([OLD], [[null, OLD]]) }],
      layout: [{ id: 'l', name: OLD }],
    }),
  ]);
  const moment = {
    kind: 'event',
    id: 'cl-owed',
    vehicleId: 'cl-unit',
    at: AT.toISOString(),
    type: OLD,
    channel: null,
    speedKmh: null,
    lat: null,
    lon: null,
  };
  await db.insert(batchQueue).values({
    batch: { gateway: 'g', sentAt: AT.toISOString() },
    units: ['cl-cam'],
    owed: { refresh: [], pulls: [], verdicts: [], replays: [], moments: [moment] },
  });

  await migrate();

  const events = new Map((await db.select().from(event)).map((row) => [row.id, row]));
  expect(events.get('cl-old')).toMatchObject({ type: NEW, severity: 3, key: 'cl-old', detail: {} });
  expect(events.get('cl-other')).toMatchObject({ type: 'fatigue', detail: {} });
  const marked = [...events.values()].filter((row) => 'byAlert' in (row.detail as object));
  expect(marked.map((row) => row.id).sort()).toEqual(['cl-by-alert', 'cl-named', 'cl-replaced']);
  expect(events.get('cl-replaced')?.detail).toEqual({
    cameraSeverity: 3,
    alarmLevel: 1,
    byAlert: true,
  });

  const alerts = new Map((await db.select().from(alert)).map((row) => [row.id, row]));
  expect(alerts.get('clone')?.trigger).toEqual({ kind: 'event', types: [NEW] });
  expect(alerts.get('clone')?.triggerEditedAt).toEqual(new Date('2026-11-01T00:00:00Z'));
  expect(alerts.get('clboth')?.trigger).toEqual({ kind: 'event', types: ['sos', NEW] });
  const fired = new Map((await db.select().from(alertFiring)).map((row) => [row.id, row.trigger]));
  expect(fired.get('cl-f1')).toEqual({ type: NEW, eventId: 'cl-named' });
  expect(fired.get('cl-f2')).toEqual({ type: 'sos' });
  const pushed = (await db.select().from(alertAction).where(eq(alertAction.id, 'cl-a2')))[0];
  expect(pushed?.result).toEqual({ alarm: { type: NEW, severity: 5 }, done: [] });

  const stored = async (key: string) =>
    (await db.select().from(setting).where(eq(setting.key, key)))[0]?.value;
  expect(await stored('letters')).toEqual({ sender: 'S', names: { [NEW]: 'New', sos: 'Help' } });
  expect(await stored('unitViews')).toEqual({ views: [{ id: 'v', cards: cards([NEW]).cards }] });
  const people = new Map((await db.select().from(user)).map((row) => [row.id, row.notifying]));
  expect(people.get('cl-u')).toEqual(
    wants(
      ['sos', NEW],
      [
        [null, NEW],
        ['cl-unit', NEW],
        ['cl-unit', null],
      ],
    ),
  );
  expect(people.get('cl-quiet')).toBeNull();
  const reports = new Map((await db.select().from(savedReport)).map((row) => [row.id, row.query]));
  expect(reports.get('cl-r1')).toEqual(spec(NEW, NEW));
  expect(reports.get('cl-r2')).toEqual(spec([NEW, 'tow'], NEW));
  expect(reports.get('cl-r3')).toEqual({ filter: [{ field: 'note', value: OLD }] });
  const [board] = await db.select().from(dashboard).where(eq(dashboard.id, 'cl-board'));
  expect(board?.definition).toEqual(cards([NEW, 'sos']));
  const [share] = await db.select().from(dashboardShare).where(eq(dashboardShare.id, 'cl-share'));
  expect(share?.taken).toEqual({ at: 1, widgets: [spec(NEW, NEW)] });
  expect(share?.over).toEqual({ filter: [{ field: 'type', op: '=', value: NEW }] });

  const bin = new Map((await db.select().from(trash)).map((row) => [row.id, row]));
  expect(bin.get('cl-t1')?.rows).toEqual({
    dashboard: [{ id: 'x', definition: cards([NEW]) }],
    dashboard_share: [{ id: 'y', taken: null, over: { only: { type: [NEW] } } }],
  });
  expect(bin.get('cl-t2')?.rows).toEqual({ saved_report: [{ id: 'x', query: spec(NEW, 'sos') }] });
  expect(bin.get('cl-t3')?.rows).toEqual({
    user: [{ id: 'x', notifying: wants([NEW], [[null, NEW]]) }],
    layout: [{ id: 'l', name: OLD }],
  });
  const gone = [...bin.values()].find((row) => row.recordId === 'clgone');
  await restoreFromTrash(gone?.id ?? '');
  const [back] = await db.select().from(alert).where(eq(alert.id, 'clgone'));
  expect(back?.trigger).toEqual({ kind: 'event', types: ['sos', NEW] });

  await jobs().run(INTAKE);
  expect(await db.select().from(batchQueue)).toEqual([]);
  const heard = await db.select().from(alertFiring).where(eq(alertFiring.alertId, 'clone'));
  expect(heard.map((row) => row.trigger)).toContainEqual(
    expect.objectContaining({ type: NEW, eventId: 'cl-owed' }),
  );
});
