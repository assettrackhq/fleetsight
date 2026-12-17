import { describe, expect, it } from 'vitest';
import { cleanCards } from './cards';

describe('cleanCards', () => {
  it('reads nothing out of what is not a list', () => {
    expect(cleanCards({ not: 'a list' })).toEqual([]);
  });

  it('keeps a tasks card on the chart show it was saved with', () => {
    const cards = cleanCards(
      ['table', 'number', 'line', 'bars'].map((show) => ({
        key: `tasks-${show}`,
        w: 3,
        h: 4,
        config: { data: 'tasks', show, fields: [], only: {} },
      })),
    );
    expect(cards.map((c) => [c.config.data, c.config.show])).toEqual([
      ['tasks', 'table'],
      ['tasks', 'number'],
      ['tasks', 'line'],
      ['tasks', 'bars'],
    ]);
  });

  it('drops a card without a config or of data it does not know', () => {
    const cards = cleanCards([
      { key: 'bare', w: 3, h: 2 },
      { key: 'gone', w: 3, h: 2, config: { data: 'custom', show: 'number', fields: [], only: {} } },
    ]);
    expect(cards).toEqual([]);
  });

  it('falls back to the source default for a show it does not offer', () => {
    const cards = cleanCards([
      {
        key: 'sensors',
        w: 3,
        h: 2,
        config: { data: 'sensors', show: 'chart', fields: [], only: {} },
      },
    ]);
    expect(cards[0]?.config.show).toBe('list');
  });

  it('leaves the cards of the model as they were saved', () => {
    const card = (data: string, show: string, only = {}) => ({
      key: `${data}-${show}`,
      w: 1,
      h: 1,
      config: { data, show, fields: [], only },
    });
    const cards = cleanCards([
      card('video', 'library', { camera: ['1'] }),
      card('sensors', 'line'),
    ]);
    expect(cards.map((c) => c.config.show)).toEqual(['library', 'line']);
    expect(cards[0]?.config.only).toEqual({ camera: ['1'] });
    expect(cards[1]?.config).toMatchObject({ widget: { view: { field: 'value' } } });
  });

  it('keeps every card and holds sizes to the grid', () => {
    const wide = { w: 30, h: 0, config: { data: 'sensors', show: 'list', fields: [], only: {} } };
    const cards = cleanCards(['a', 'b', 'c'].map((key) => ({ key, ...wide })));
    expect(cards.map((c) => [c.key, c.w, c.h])).toEqual([
      ['a', 12, 2],
      ['b', 12, 2],
      ['c', 12, 2],
    ]);
  });

  it('places cards stored before places at the first free spot around the placed ones', () => {
    const config = { data: 'info', show: 'list', fields: [], only: {} };
    const cards = cleanCards([
      { key: 'old', w: 6, h: 2, config },
      { key: 'kept', x: 0, y: 0, w: 6, h: 2, config },
      { key: 'low', x: 3, y: 9, w: 4, h: 2, config },
      { key: 'over', x: 0, y: 1, w: 6, h: 2, config },
    ]);
    expect(cards.map(({ key, x, y }) => [key, x, y])).toEqual([
      ['kept', 0, 0],
      ['old', 6, 0],
      ['over', 0, 2],
      ['low', 3, 9],
    ]);
  });
});
