import { describe, expect, it } from 'vitest';
import { configOf, SOURCES, sourcesIn } from './data';
import { showsIn } from './data/model';
import { BUILT_IN, readViews } from './views';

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
            config: { data: 'fuel', show: 'facts', fields: [], only: {}, time: 'period' },
          },
        ],
      },
      { id: 'b', name: 'B', cards: [] },
    ]);
    expect(views.map((v) => v.id)).toEqual(['a', 'b']);
    expect(views[0]?.cards).toEqual([]);
  });
});

describe('sources across many units', () => {
  const many = { unitIds: [] };
  it('offers only the shows that read many units, and starts a card on one', () => {
    for (const source of sourcesIn(many)) {
      expect(source.many.every((s) => source.shows.includes(s))).toBe(true);
      expect(source.many.length).toBeGreaterThan(0);
      expect(showsIn(source, many)).toEqual(source.many);
      expect(source.many).toContain(configOf(source.key, {}, many).show);
    }
    expect(SOURCES.filter((s) => !sourcesIn(many).includes(s)).map((s) => s.key)).toEqual(['log']);
    expect(configOf('info', {}, many).show).toBe('table');
    expect(configOf('report')).toMatchObject({ show: 'table', reportId: 'trips' });
    expect(configOf('report').widget).toBeUndefined();
  });
});
