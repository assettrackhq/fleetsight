import { afterEach, describe, expect, it, vi } from 'vitest';
import { configOf, SOURCES, sourcesIn } from './data';
import { showsIn } from './data/model';
import { deleteMessage, scopeLabel, targetsFor } from './target';
import {
  BUILT_IN,
  changesOf,
  type DeletedView,
  deletedOf,
  moved,
  putViews,
  readViews,
  restoreView,
  type View,
  viewsOf,
} from './views';

describe('readViews', () => {
  it('serves the built-in view while the fleet has none', () => {
    const [only] = readViews([]);
    expect(only?.id).toBe(BUILT_IN);
    expect(only?.version).toBe(0);
    expect(only?.cards.length).toBeGreaterThan(5);
  });

  it('keeps the stored views in order and drops cards this console cannot read', () => {
    const views = readViews([
      {
        id: 'a',
        version: 1,
        name: 'A',
        cards: [
          {
            key: 'x',
            w: 3,
            h: 2,
            config: { data: 'fuel', show: 'facts', fields: [], only: {} },
          },
        ],
      },
      { id: 'b', version: 2, name: 'B', cards: [] },
    ]);
    expect(views.map((v) => v.id)).toEqual([BUILT_IN, 'a', 'b']);
    expect(views[1]?.cards).toEqual([]);
    expect(views[2]?.version).toBe(2);
  });

  it('puts the stored standard view first and shows it on every unit', () => {
    const views = readViews([
      { id: 'a', version: 1, name: 'A', cards: [] },
      { id: BUILT_IN, version: 3, name: 'Ours', cards: [], shownOn: { unitId: 'v1' } },
    ]);
    expect(views).toEqual([
      { id: BUILT_IN, version: 3, name: 'Ours', cards: [] },
      { id: 'a', version: 1, name: 'A', cards: [] },
    ]);
  });
});

describe('putViews', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns the answer the PUT wrote, read as views', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ views: [{ id: 'b', version: 1, name: 'B', cards: [] }] }), {
            status: 200,
          }),
      ),
    );
    const saved = await putViews([], [{ id: 'b', version: 0, name: 'B', cards: [] }]);
    expect(saved.map((v) => v.id)).toEqual([BUILT_IN, 'b']);
  });

  it('rejects with the server refusal so the editor can keep its draft', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Too many views' }), { status: 400 })),
    );
    await expect(putViews([], [{ id: 'a', version: 0, name: 'A', cards: [] }])).rejects.toThrow(
      'Too many views',
    );
  });
});

describe('changesOf', () => {
  const stored = (id: string, version: number, name = id): View => ({
    id,
    version,
    name,
    cards: [],
  });

  it('sends only the view that changed, at the version it was read at', () => {
    const from = [stored(BUILT_IN, 0), stored('a', 1), stored('b', 1)];
    const to = [stored(BUILT_IN, 0), stored('a', 1), stored('b', 1, 'B changed')];
    expect(changesOf(from, to)).toEqual({
      views: [{ id: 'b', version: 1, name: 'B changed', cards: [] }],
    });
  });

  it('sends a new view at version 0 and the order it was placed in', () => {
    const from = [stored(BUILT_IN, 0), stored('a', 1)];
    const copy = { ...stored('copy', 0, 'A copy') };
    const to = [stored(BUILT_IN, 0), stored('a', 1), copy];
    expect(changesOf(from, to)).toEqual({
      views: [{ id: 'copy', version: 0, name: 'A copy', cards: [] }],
      order: [BUILT_IN, 'a', 'copy'],
    });
  });

  it('sends the views removed at the version they were read at, and the remaining order', () => {
    const from = [stored(BUILT_IN, 0), stored('a', 1), stored('b', 2)];
    const to = [stored(BUILT_IN, 0), stored('b', 2)];
    expect(changesOf(from, to)).toEqual({
      views: [],
      removed: [{ id: 'a', version: 1 }],
      order: [BUILT_IN, 'b'],
    });
  });

  it('sends the order alone when views were only moved', () => {
    const from = [stored(BUILT_IN, 0), stored('a', 1), stored('b', 1)];
    const to = [stored(BUILT_IN, 0), stored('b', 1), stored('a', 1)];
    expect(changesOf(from, to)).toEqual({ views: [], order: [BUILT_IN, 'b', 'a'] });
  });
});

const view = (id: string, shownOn?: View['shownOn']): View => ({
  id,
  version: 1,
  name: id,
  cards: [],
  shownOn,
});
const group = (id: string, unitIds: string[]) => ({ id, name: id, unitIds, createdAt: '' });

describe('the views of one unit', () => {
  const groups = [group('vans', ['v1', 'v2']), group('trucks', ['v3'])];
  const views = [
    view(BUILT_IN),
    view('v1 only', { unitId: 'v1' }),
    view('vans', { groupId: 'vans' }),
    view('trucks', { groupId: 'trucks' }),
    view('gone', { groupId: 'deleted' }),
    view('all'),
  ];
  const idsOf = (unitId: string) => viewsOf(views, unitId, groups).map((v) => v.id);

  it("are its own, its groups' and every unit's", () => {
    expect(idsOf('v1')).toEqual([BUILT_IN, 'v1 only', 'vans', 'all']);
    expect(idsOf('v2')).toEqual([BUILT_IN, 'vans', 'all']);
    expect(idsOf('v3')).toEqual([BUILT_IN, 'trucks', 'all']);
    expect(idsOf('v4')).toEqual([BUILT_IN, 'all']);
  });

  it('move past the next tab on the page, over the views of other units', () => {
    const shown = viewsOf(views, 'v1', groups);
    const after = moved(views, shown, 'all', -1);
    expect(viewsOf(after, 'v1', groups).map((v) => v.id)).toEqual([
      BUILT_IN,
      'v1 only',
      'all',
      'vans',
    ]);
    expect(after).toHaveLength(views.length);
    expect(moved(after, viewsOf(after, 'v1', groups), 'all', 1).map((v) => v.id)).toEqual([
      BUILT_IN,
      'v1 only',
      'vans',
      'all',
      'trucks',
      'gone',
    ]);
  });

  it('never move the standard view or pass it', () => {
    const shown = viewsOf(views, 'v1', groups);
    expect(moved(views, shown, BUILT_IN, 1)).toBe(views);
    expect(moved(views, shown, 'v1 only', -1)).toBe(views);
    expect(moved(views, shown, 'all', 1)).toBe(views);
  });

  it("are given to all units, this one or its groups; the fleet's list offers every group", () => {
    const unit = { id: 'v1', name: 'Van 1' };
    expect(targetsFor(undefined, unit, groups).map((t) => t.label)).toEqual([
      'All units',
      'This unit',
      'vans',
    ]);
    const fleet = [unit, { id: 'v2', name: 'Van 2' }];
    expect(targetsFor({ unitId: 'v2' }, unit, groups, fleet).map((t) => t.label)).toEqual([
      'All units',
      'Van 1',
      'vans',
      'trucks',
      'Van 2',
    ]);
    expect(targetsFor({ groupId: 'deleted' }, unit, groups, fleet).at(-1)?.label).toBe(
      'Deleted group',
    );
  });
});

describe('sources across many units', () => {
  const many = { unitIds: [] };
  it('offers only the shows that read many units, and starts a card on one', () => {
    for (const source of sourcesIn(many)) {
      expect(showsIn(source, many)).toEqual(source.many);
      expect(source.many).toContain(configOf(source.key, {}, many).show);
    }
    expect(SOURCES.filter((s) => !sourcesIn(many).includes(s)).map((s) => s.key)).toEqual(['log']);
    expect(configOf('info', {}, many).show).toBe('table');
    expect(configOf('report')).toMatchObject({ show: 'table', reportId: 'trips' });
    expect(configOf('report').widget).toBeUndefined();
  });
});

describe('restoreView', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the deleted view at the version it was read at and reads the answer back', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            views: [{ id: 'b', version: 3, name: 'B', cards: [] }],
            deleted: [],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetch);
    const back = await restoreView({ id: 'b', version: 2 });
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body))).toEqual({
      views: [],
      restored: [{ id: 'b', version: 2 }],
    });
    expect(back.map((v) => v.id)).toEqual([BUILT_IN, 'b']);
    expect(back[1]?.version).toBe(3);
  });

  it('rejects with the server refusal when the deleted view is already gone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ error: 'No longer there' }), { status: 409 }),
      ),
    );
    await expect(restoreView({ id: 'b', version: 2 })).rejects.toThrow('No longer there');
  });
});

describe('scope labels', () => {
  const units = [
    { id: 'v1', name: 'Van 3' },
    { id: 'v2', name: 'Car 7' },
  ];
  const groups = [{ id: 'g1', name: 'Miami depot' }];

  it('name every unit, one group, this unit on its page or one unit over the fleet', () => {
    expect(scopeLabel(undefined, 'v1', units, groups)).toBe('All units');
    expect(scopeLabel({ unitId: 'v1' }, 'v1', units, groups)).toBe('This unit');
    expect(scopeLabel({ groupId: 'g1' }, 'v1', units, groups)).toBe('Miami depot');
    expect(scopeLabel({ unitId: 'v1' }, null, units, groups)).toBe('Van 3');
    expect(scopeLabel({ groupId: 'gone' }, null, units, groups)).toBe('Deleted group');
    expect(scopeLabel({ groupId: 'g1' }, null, units, null)).toBe('Unit group');
  });

  it('say what deleting a view leaves, by the scope it was shown on', () => {
    expect(deleteMessage(undefined, units, groups)).toBe(
      'Every unit loses this view. It can be restored from the Settings menu.',
    );
    expect(deleteMessage({ groupId: 'g1' }, units, null)).toBe(
      "Every unit in the view's group loses it. It can be restored from the Settings menu.",
    );
    expect(deleteMessage({ groupId: 'g1' }, units, groups)).toBe(
      'Every unit in Miami depot loses this view. It can be restored from the Settings menu.',
    );
    expect(deleteMessage({ unitId: 'v1' }, units, groups)).toBe(
      'Van 3 loses this view. It can be restored from the Settings menu.',
    );
  });
});

describe('deleted views of one page', () => {
  const deleted: DeletedView[] = [
    {
      ...view('all'),
      deletedAt: '2026-03-16T12:00:00.000Z',
      purgeAfter: '2026-04-15T12:00:00.000Z',
    },
    {
      ...view('v1 only', { unitId: 'v1' }),
      deletedAt: '2026-03-15T12:00:00.000Z',
      purgeAfter: '2026-04-14T12:00:00.000Z',
    },
    {
      ...view('vans', { groupId: 'vans' }),
      deletedAt: '2026-03-14T12:00:00.000Z',
      purgeAfter: '2026-04-13T12:00:00.000Z',
    },
  ];
  const groups = [group('vans', ['v1', 'v2'])];

  it("lists a unit's own, its groups' and every unit's, and the whole fleet in Objects", () => {
    expect(deletedOf(deleted, 'v1', groups).map((v) => v.id)).toEqual(['all', 'v1 only', 'vans']);
    expect(deletedOf(deleted, 'v3', groups).map((v) => v.id)).toEqual(['all']);
    expect(deletedOf(deleted, null, groups).map((v) => v.id)).toEqual(['all', 'v1 only', 'vans']);
  });
});
