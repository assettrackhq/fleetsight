import { VIEW_KINDS } from '@routly/contract';
import { expect, it, vi } from 'vitest';

/// Import drivers first: dashboard/report must never read a partially initialized report engine
/// through the driver-message/media/shared-screen dependency path.
await import('../drivers/index.js');
const { db } = await import('../../db/client.js');
const { deps } = await import('../../ports/index.js');
const { dashboard, driver, driverAssignment, driverGroup, driverGroupMember, event, vehicle } =
  await import('../../db/schema.js');
const { deleteSavedReport, saveReport, updateReport } = await import('./report.js');
const { eq } = await import('drizzle-orm');
const {
  DashboardConflictError,
  getDashboard,
  listDashboards,
  removeDashboard,
  runDashboard,
  runLinkedDashboard,
  saveDashboard,
  updateDashboard,
} = await import('./dashboard.js');

const ME = { id: 'u1', name: 'Owner' };
const WINDOW = { from: '2026-03-01', to: '2026-03-07' };
const COUNT = {
  source: 'events',
  window: WINDOW,
  groupBy: [{ field: 'at', granularity: 'day' }],
  metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
};
const screen = (widgets: unknown[]) => ({ parameters: WINDOW, widgets });
const tile = (query: unknown, kind = 'line') => ({
  title: 'Alarms a day',
  layout: { x: 0, y: 0, w: 6, h: 4 },
  query,
  view: { kind, field: 'events' },
});

it('keeps a screen whose widgets ask questions, and gives each one an id', async () => {
  const saved = await saveDashboard(
    'Week',
    screen([
      tile(COUNT),
      { layout: { x: 6, y: 0, w: 6, h: 4 }, view: { kind: 'text', text: 'Read me' } },
    ]),
    ME,
  );
  if ('error' in saved) throw new Error(saved.error);

  expect(saved.name).toBe('Week');
  expect(saved.visibility).toBe('install');
  /// Widgets are shorthand: each one is kept as a card, a report card or a note.
  expect(saved.definition.cards).toHaveLength(2);
  for (const one of saved.definition.cards) expect(one.key).toMatch(/\S/);
  expect(saved.definition.cards[0]?.config).toMatchObject({ data: 'report', show: 'line' });
  expect(saved.definition.cards[1]?.config).toMatchObject({
    data: 'note',
    show: 'text',
    text: 'Read me',
  });
  expect(saved.definition.cards[1]?.config.widget).toBeUndefined();
  expect((await listDashboards(null)).map((one) => one.id)).toContain(saved.id);
});

it('refuses a widget the compiler cannot answer, and a layout the grid has no room for', async () => {
  const bad = await saveDashboard(
    'Bad',
    screen([tile({ ...COUNT, metrics: [{ field: 'nope', agg: 'sum' }] })]),
    ME,
  );
  expect(bad).toMatchObject({
    error: 'widgets[0].query.metrics[0].field: expected a field of the `events` source',
    hint: expect.stringContaining("describe_schema({ of: 'report' })"),
  });

  const wide = await saveDashboard(
    'Wide',
    screen([{ ...tile(COUNT), layout: { x: 0, y: 0, w: 13, h: 4 } }]),
    ME,
  );
  expect(wide).toMatchObject({
    error: 'widgets[0].layout.w: expected a number at most 12',
    hint: expect.stringContaining("describe_schema({ of: 'dashboard' })"),
  });

  const wrongView = await saveDashboard(
    'Wrong view',
    screen([{ ...tile(COUNT), view: { kind: 'donut' } }]),
    ME,
  );
  expect(wrongView).toMatchObject({
    error: `widgets[0].view.kind: expected one of ${VIEW_KINDS.join(', ')}`,
    hint: expect.stringContaining("describe_schema({ of: 'dashboard' })"),
  });

  expect(await saveDashboard('  ', screen([]), ME)).toEqual({ error: 'a name' });
});

it('patches the parts that arrived and leaves the rest', async () => {
  const saved = await saveDashboard('Before', screen([tile(COUNT)]), ME);
  if ('error' in saved) throw new Error(saved.error);

  expect(saved.version).toBe(1);

  const renamed = await updateDashboard(
    saved.id,
    ME.id,
    { name: 'After', visibility: 'private' },
    1,
  );
  if ('error' in renamed) throw new Error(renamed.error);
  expect(renamed.name).toBe('After');
  expect(renamed.visibility).toBe('private');
  expect(renamed.definition.cards).toHaveLength(1);
  expect(renamed.version).toBe(2);

  expect(await updateDashboard(saved.id, ME.id, { visibility: 'world' }, 2)).toEqual({
    error: 'visibility: install, private',
  });
  expect(await updateDashboard('nope', null, { name: 'x' }, 1)).toEqual({
    error: 'no such dashboard',
  });

  expect(await removeDashboard(saved.id, 'somebody-else')).toBe(false);
  expect(await updateDashboard(saved.id, null, { name: 'x' }, 2)).toEqual({
    error: 'no such dashboard',
  });
  expect(await runDashboard(saved.id, null, 'UTC')).toEqual({ error: 'no such dashboard' });
  expect(await runLinkedDashboard(saved.id)).toHaveProperty('name', 'After');
  expect(await removeDashboard(saved.id, ME.id)).toBe(true);
  expect(await getDashboard(saved.id)).toBeUndefined();
  expect(await removeDashboard(saved.id, null)).toBe(false);
});

it('refuses a save over a newer version and takes the one it read', async () => {
  const saved = await saveDashboard('Versioned', screen([tile(COUNT)]), ME);
  if ('error' in saved) throw new Error(saved.error);

  const once = await updateDashboard(saved.id, ME.id, { name: 'First' }, saved.version);
  if ('error' in once) throw new Error(once.error);
  expect(once.version).toBe(2);

  await expect(updateDashboard(saved.id, ME.id, { name: 'Stale' }, saved.version)).rejects.toThrow(
    DashboardConflictError,
  );
  expect((await getDashboard(saved.id))?.name).toBe('First');

  const retried = await updateDashboard(saved.id, ME.id, { name: 'Retried' }, once.version);
  if ('error' in retried) throw new Error(retried.error);
  expect(retried.name).toBe('Retried');
  expect(retried.version).toBe(3);
});

it('resolves a stored driver scope only for a dashboard caller', async () => {
  await db.insert(vehicle).values({ id: 'du', ident: 'cam-du', name: 'Driver unit' });
  await db.insert(driver).values([
    { id: 'direct', name: 'Direct', status: 'active' },
    { id: 'grouped', name: 'Grouped', status: 'active' },
    { id: 'excluded', name: 'Excluded', status: 'active' },
  ]);
  await db.insert(driverGroup).values({ id: 'dg', name: 'Reporting group' });
  await db.insert(driverGroupMember).values({ groupId: 'dg', driverId: 'grouped' });
  await db.insert(driverAssignment).values(
    (
      [
        ['grouped', '2026-03-02T09:00:00Z'],
        ['direct', '2026-03-02T10:00:00Z'],
        ['excluded', '2026-03-02T11:00:00Z'],
      ] as const
    ).map(([driverId, at]) => ({
      id: `${driverId}-assignment`,
      vehicleId: 'du',
      driverId,
      source: 'app' as const,
      beganAt: new Date(at),
      endedAt: new Date(new Date(at).getTime() + 30 * 60_000),
    })),
  );
  await db.insert(event).values(
    (
      [
        ['direct', '2026-03-02T10:00:00Z'],
        ['grouped', '2026-03-02T09:00:00Z'],
        ['excluded', '2026-03-02T12:00:00Z'],
      ] as const
    ).map(([driverId, at]) => ({
      id: `${driverId}-event`,
      key: `${driverId}-event`,
      ident: 'cam-du',
      vehicleId: 'du',
      type: 'harsh_brake',
      severity: 1,
      occurredAt: new Date(at),
      receivedAt: new Date(at),
    })),
  );
  const query = {
    source: 'events',
    groupBy: ['driverId'],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
    driverIds: ['direct'],
    driverGroupIds: ['dg'],
    sort: [{ by: 'driverId' }],
  };
  const kept = await saveReport('Personal', query, ME, 'owner');
  if ('error' in kept) throw new Error(kept.error);
  const saved = await saveDashboard(
    'Personal',
    {
      ...screen([tile({ ...COUNT, driverIds: ['direct'] })]),
      cards: [
        {
          key: 'personal-template',
          w: 6,
          h: 4,
          x: 6,
          y: 0,
          config: { data: 'report', show: 'table', fields: [], only: {}, reportId: kept.id },
        },
      ],
    },
    ME,
  );
  if ('error' in saved) throw new Error(saved.error);
  for (const role of [undefined, 'viewer'] as const) {
    const denied = await runDashboard(saved.id, null, 'UTC', {}, undefined, role);
    if ('error' in denied) throw new Error(denied.error);
    expect(denied.widgets).toHaveLength(2);
    expect(
      denied.widgets.every((one) => one.error === 'Driver selection needs drivers.read.'),
    ).toBe(true);
  }
  const ran = await runDashboard(saved.id, null, 'UTC', {}, undefined, 'owner');
  if ('error' in ran) throw new Error(ran.error);
  expect(ran.widgets.find((one) => one.id !== 'personal-template')?.answer?.rows).toEqual([
    { at: '2026-03-02', events: 1 },
  ]);
  expect(ran.widgets.find((one) => one.id === 'personal-template')?.answer?.rows).toEqual([
    { driverId: 'direct', events: 1 },
    { driverId: 'grouped', events: 1 },
  ]);
});

it('runs a card showing a template over the screen’s units and period, as the template now is', async () => {
  await db.insert(vehicle).values([
    { id: 'va', ident: 'cam-va', name: 'Van A' },
    { id: 'vb', ident: 'cam-vb', name: 'Van B' },
  ]);
  const kept = await saveReport(
    'Units',
    { source: 'units', columns: ['unit', 'plate'], sort: [{ by: 'unit' }] },
    ME,
  );
  if ('error' in kept) throw new Error(kept.error);
  const saved = await saveDashboard(
    'Live report',
    {
      parameters: { ...WINDOW, unitIds: ['va'] },
      cards: [card('rep', { data: 'report', show: 'table', reportId: kept.id })],
    },
    ME,
  );
  if ('error' in saved) throw new Error(saved.error);

  const ran = await runDashboard(saved.id, null, 'UTC');
  if ('error' in ran) throw new Error(ran.error);
  expect(ran.widgets[0]?.view).toEqual({ kind: 'table' });
  expect(ran.widgets[0]?.answer?.rows.map((row) => row.unit)).toEqual(['Van A']);
  expect(ran.widgets[0]?.answer?.columns.map((c) => c.key)).toEqual(['unit', 'plate']);

  /// The caller's scope replaces the screen's, as for any card.
  const both = await runDashboard(saved.id, null, 'UTC', { unitIds: ['va', 'vb'] });
  if ('error' in both) throw new Error(both.error);
  expect(both.widgets[0]?.answer?.rows.map((row) => row.unit)).toEqual(['Van A', 'Van B']);

  /// Editing the template is editing every card that shows it.
  await updateReport(kept.id, { spec: { source: 'units', columns: ['unit'] } });
  const edited = await runDashboard(saved.id, null, 'UTC');
  if ('error' in edited) throw new Error(edited.error);
  expect(edited.widgets[0]?.answer?.columns.map((c) => c.key)).toEqual(['unit']);

  await deleteSavedReport(kept.id);
  const gone = await runDashboard(saved.id, null, 'UTC');
  if ('error' in gone) throw new Error(gone.error);
  expect(gone.widgets[0]).toMatchObject({ id: 'rep', error: 'This report is gone.' });
});

it('reads a screen stored before cards as cards, and keeps the stored row as it was', async () => {
  await db.insert(dashboard).values({
    id: 'old-1',
    name: 'Kept as widgets',
    definition: {
      parameters: WINDOW,
      widgets: [
        { id: 'a', ...tile(COUNT), layout: { x: 6, y: 2, w: 6, h: 4 } },
        { layout: { x: 0, y: 0, w: 4, h: 2 }, view: { kind: 'text', text: 'Hello' } },
      ],
    } as never,
  });

  const read = await getDashboard('old-1');
  expect(read?.definition.parameters).toEqual(WINDOW);
  expect(read?.definition.cards.map(({ key, x, y, w, h }) => ({ key, x, y, w, h }))).toEqual([
    { key: 'a', x: 6, y: 2, w: 6, h: 4 },
    { key: 'w1', x: 0, y: 0, w: 4, h: 2 },
  ]);
  expect(read?.definition.cards[0]?.config).toMatchObject({
    data: 'report',
    show: 'line',
    title: 'Alarms a day',
    widget: { query: COUNT, view: { kind: 'line', field: 'events' } },
  });
  expect(read?.definition.cards[1]?.config).toEqual({
    data: 'note',
    show: 'text',
    fields: [],
    only: {},
    text: 'Hello',
  });
  /// Read twice, it names its cards the same, so a run of one card finds it again.
  expect((await getDashboard('old-1'))?.definition.cards[1]?.key).toBe('w1');
  expect(
    (await listDashboards(null)).find((one) => one.id === 'old-1')?.definition.cards,
  ).toHaveLength(2);

  const ran = await runDashboard('old-1', null, 'UTC', {}, 'a');
  if ('error' in ran) throw new Error(ran.error);
  expect(ran.widgets[0]).toMatchObject({ id: 'a', view: { kind: 'line', field: 'events' } });
  expect(ran.widgets[0]?.layout).toEqual({ x: 6, y: 2, w: 6, h: 4 });

  const stored = (await db.select().from(dashboard).where(eq(dashboard.id, 'old-1')))[0];
  expect(stored?.definition).toHaveProperty('widgets');
});

const card = (key: string, config: Record<string, unknown>) => ({
  key,
  x: 0,
  y: 0,
  w: 3,
  h: 2,
  config: { fields: [], only: {}, ...config },
});
const DISTANCE = {
  title: 'Distance',
  layout: { x: 0, y: 0, w: 3, h: 2 },
  query: {
    source: 'trips',
    window: { from: '', to: '' },
    metrics: [{ field: 'distanceKm', agg: 'sum', as: 'distanceKm', label: 'km' }],
  },
  view: { kind: 'number', field: 'distanceKm' },
};

it('keeps cards of every kind, runs the ones a report answers, and leaves the rest to the console', async () => {
  const saved = await saveDashboard(
    'Cards',
    {
      parameters: { ...WINDOW, unitIds: [], groupBy: 'week', compare: 'previous' },
      cards: [
        card('map', { data: 'info', show: 'map' }),
        /// A card made on a unit's page has no window of its own: the run stamps the screen's on.
        card('km', { data: 'events', show: 'line', widget: DISTANCE }),
        card('sensor', {
          data: 'sensors',
          show: 'line',
          widget: { ...DISTANCE, query: { ...DISTANCE.query, source: 'sensors' } },
        }),
        card('note', { data: 'note', show: 'text', text: 'Week one' }),
      ],
    },
    ME,
  );
  if ('error' in saved) throw new Error(saved.error);
  expect(saved.definition.parameters).toMatchObject({ groupBy: 'week', compare: 'previous' });

  const ran = await runDashboard(saved.id, null, 'UTC');
  if ('error' in ran) throw new Error(ran.error);
  expect(ran.widgets.map((one) => one.id)).toEqual(['km', 'note']);
  expect(ran.widgets[0]?.error).toBeUndefined();
  expect(ran.widgets[0]?.view).toEqual({ kind: 'line', field: 'distanceKm' });
  /// The page's grouping: one point a week, not the whole window in one.
  expect(ran.widgets[0]?.answer?.columns.map((c) => c.key)).toContain('day');
  expect(ran.widgets[1]).toMatchObject({ view: { kind: 'text', text: 'Week one' } });
  expect(await runDashboard(saved.id, null, 'UTC', {}, 'map')).toEqual({
    error: 'no card map on this dashboard that a run answers',
  });

  expect(
    await saveDashboard(
      'Twice',
      {
        cards: [
          card('a', { data: 'info', show: 'list' }),
          card('a', { data: 'info', show: 'list' }),
        ],
      },
      ME,
    ),
  ).toMatchObject({
    error: 'cards[1].key: expected a key no other card has',
    hint: expect.stringContaining("describe_schema({ of: 'dashboard' })"),
  });
  expect(await saveDashboard('None', {}, ME)).toMatchObject({
    error: 'cards: expected a list of cards or widgets, empty or not',
    hint: expect.stringContaining("describe_schema({ of: 'dashboard' })"),
  });
});

it('refuses a widget with a field it does not know, or a chart with no question', async () => {
  /// `spec` for `query` is the likely slip; dropped quietly, it would keep a card that asks nothing.
  const misnamed = await saveDashboard(
    'Slip',
    screen([{ layout: { x: 0, y: 0, w: 6, h: 4 }, spec: COUNT, view: { kind: 'line' } }]),
    ME,
  );
  expect(misnamed).toMatchObject({
    error: 'widgets[0].spec: not accepted here; expected one of id, title, layout, query, view',
    hint: expect.stringContaining("describe_schema({ of: 'dashboard' })"),
  });

  const beyond = await saveDashboard('Beyond', { widgets: [], spec: COUNT }, ME);
  expect(beyond).toMatchObject({
    error: 'spec: not accepted here; expected one of parameters, cards, widgets',
  });

  const blank = await saveDashboard(
    'Blank',
    screen([{ layout: { x: 0, y: 0, w: 6, h: 4 }, view: { kind: 'line' } }]),
    ME,
  );
  expect(blank).toMatchObject({
    error: 'widgets[0].query: expected a query unless the view is text',
    hint: expect.stringContaining("describe_schema({ of: 'dashboard' })"),
  });
});

it('names the submitted path of a malformed card filter and accepts the fixed follow-up', async () => {
  const query = (filter: unknown) => ({
    source: 'events',
    window: WINDOW,
    filter,
  });
  const widget = (filter: unknown) => ({
    layout: { x: 0, y: 0, w: 6, h: 4 },
    view: { kind: 'table' },
    query: query(filter),
  });
  const missing = await saveDashboard(
    'Missing op',
    {
      cards: [
        card('a', {
          data: 'report',
          show: 'table',
          widget: widget([{ field: 'unitId', value: 'u1' }]),
        }),
      ],
    },
    ME,
  );
  expect(missing).toMatchObject({
    error:
      'cards[0].config.widget.query.filter[0].op: expected one of =, !=, >, >=, <, <=, in, contains',
    hint: expect.stringContaining("describe_schema({ of: 'report' })"),
  });

  const typo = await saveDashboard(
    'Typo',
    {
      cards: [
        card('a', {
          data: 'report',
          show: 'table',
          widget: widget([{ field: 'unitId', op: '=', value: 'u1', typo: true }]),
        }),
      ],
    },
    ME,
  );
  expect(typo).toMatchObject({
    error:
      'cards[0].config.widget.query.filter[0].typo: not accepted here; expected one of field, op, value, all, any',
    hint: expect.stringContaining("describe_schema({ of: 'report' })"),
  });

  const schema = await saveDashboard(
    'Schema',
    {
      cards: [
        card('a', {
          data: 'report',
          show: 'table',
          widget: { ...widget([]), query: { ...COUNT, metrics: {} } },
        }),
      ],
    },
    ME,
  );
  expect(schema).toMatchObject({
    error: 'cards[0].config.widget.query.metrics: expected a list',
    hint: expect.stringContaining("describe_schema({ of: 'report' })"),
  });

  const fixed = await saveDashboard(
    'Fixed',
    {
      cards: [
        card('a', {
          data: 'report',
          show: 'table',
          widget: widget([{ field: 'unitId', op: '=', value: 'u1' }]),
        }),
      ],
    },
    ME,
  );
  expect(fixed).toMatchObject({ name: 'Fixed' });
});

it('names the parameter bar when the screen span is reversed, and the card when its own window is', async () => {
  const reversed = await saveDashboard(
    'Backwards',
    { parameters: { from: '2026-03-07', to: '2026-03-01' }, widgets: [tile(COUNT)] },
    ME,
  );
  expect(reversed).toMatchObject({
    error: 'parameters.to: expected a day on or after parameters.from',
    hint: expect.stringContaining("describe_schema({ of: 'dashboard' })"),
  });

  const own = await saveDashboard(
    'Own window',
    {
      cards: [
        card('a', {
          data: 'report',
          show: 'table',
          widget: {
            layout: { x: 0, y: 0, w: 6, h: 4 },
            view: { kind: 'table' },
            query: {
              source: 'events',
              window: { from: '2026-03-07', to: '2026-03-01' },
            },
          },
        }),
      ],
    },
    ME,
  );
  expect(own).toMatchObject({
    error: 'cards[0].config.widget.query.window.to: expected a day on or after from',
    hint: expect.stringContaining("describe_schema({ of: 'report' })"),
  });
});

it('keeps the submitted widget index in a column refusal', async () => {
  const bad = await saveDashboard(
    'Columns',
    screen([tile({ source: 'events', window: WINDOW, columns: [null, 'events', 'nope'] })]),
    ME,
  );
  expect(bad).toMatchObject({
    error: 'widgets[0].query.columns[2]: expected a column this answer carries',
    hint: expect.stringContaining("describe_schema({ of: 'report' })"),
  });
});

/// Runs the next read as it would have run, then removes the row before its caller goes on.
function deleteAfterNextRead(remove: () => Promise<unknown>) {
  const base = deps().database.db;
  const real = base.select.bind(base) as (...args: unknown[]) => object;
  const watch = (target: object): object =>
    new Proxy(target, {
      get(from, key) {
        const value = Reflect.get(from, key, from);
        if (key === 'then') {
          return (ok: (rows: unknown) => unknown, bad: (error: unknown) => unknown) =>
            (value as (...fns: unknown[]) => Promise<unknown>)
              .call(from, async (rows: unknown) => {
                await remove();
                return rows;
              })
              .then(ok, bad);
        }
        return typeof value === 'function'
          ? (...args: unknown[]) => {
              const next = value.apply(from, args);
              return typeof next === 'object' && next !== null ? watch(next) : next;
            }
          : value;
      },
    });
  vi.spyOn(base, 'select').mockImplementationOnce(((...args: unknown[]) =>
    watch(real(...args))) as never);
}

it('says the screen is gone when it is deleted between the check and the write', async () => {
  const saved = await saveDashboard('Racing', screen([tile(COUNT)]), ME);
  if ('error' in saved) throw new Error(saved.error);
  deleteAfterNextRead(() => db.delete(dashboard).where(eq(dashboard.id, saved.id)));
  expect(await updateDashboard(saved.id, ME.id, { name: 'Late' }, saved.version)).toEqual({
    error: 'no such dashboard',
  });
});

it('says the report is gone when it is deleted between the check and the write', async () => {
  const kept = await saveReport('Racing', { source: 'units', columns: ['unit'] }, ME);
  if ('error' in kept) throw new Error(kept.error);
  deleteAfterNextRead(() => deleteSavedReport(kept.id));
  expect(await updateReport(kept.id, { name: 'Late' })).toEqual({
    error: 'no such report',
    missing: true,
  });
});

it('refuses a screen or a report named past the longest name', async () => {
  const long = 'x'.repeat(81);
  const refused = { error: 'a name is at most 80 characters' };
  expect(await saveDashboard(long, screen([]), ME)).toEqual(refused);
  expect(await saveReport(long, { source: 'units', columns: ['unit'] }, ME)).toEqual(refused);
  const kept = await saveReport('Short', { source: 'units', columns: ['unit'] }, ME);
  if ('error' in kept) throw new Error(kept.error);
  expect(await updateReport(kept.id, { name: long })).toEqual(refused);
});
