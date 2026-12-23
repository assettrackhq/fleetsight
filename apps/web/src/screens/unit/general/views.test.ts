import { afterEach, describe, expect, it, vi } from 'vitest';
import { configOf, SOURCES, sourcesIn } from './data';
import { showsIn } from './data/model';
import { targetsFor } from './target';
import { BUILT_IN, moved, putViews, readViews, type View, viewsOf } from './views';

describe('readViews', () => {
  it('serves the built-in view while the fleet has none', () => {
    const [only] = readViews([]);
    expect(only?.id).toBe(BUILT_IN);
    expect(only?.cards.length).toBeGreaterThan(5);
  });

  it('keeps the stored views in order and drops cards this console cannot read', () => {
    const views = readViews([
      {
        id: 'a',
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
      { id: 'b', name: 'B', cards: [] },
    ]);
    expect(views.map((v) => v.id)).toEqual([BUILT_IN, 'a', 'b']);
    expect(views[1]?.cards).toEqual([]);
  });

  it('puts the stored standard view first and shows it on every unit', () => {
    const views = readViews([
      { id: 'a', name: 'A', cards: [] },
      { id: BUILT_IN, name: 'Ours', cards: [], shownOn: { unitId: 'v1' } },
    ]);
    expect(views).toEqual([
      { id: BUILT_IN, name: 'Ours', cards: [] },
      { id: 'a', name: 'A', cards: [] },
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
          new Response(JSON.stringify({ views: [{ id: 'b', name: 'B', cards: [] }] }), {
            status: 200,
          }),
      ),
    );
    const saved = await putViews([{ id: 'a', name: 'A', cards: [] }]);
    expect(saved.map((v) => v.id)).toEqual([BUILT_IN, 'b']);
  });

  it('rejects with the server refusal so the editor can keep its draft', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Too many views' }), { status: 400 })),
    );
    await expect(putViews([{ id: 'a', name: 'A', cards: [] }])).rejects.toThrow('Too many views');
  });
});

const view = (id: string, shownOn?: View['shownOn']): View => ({
  id,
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
