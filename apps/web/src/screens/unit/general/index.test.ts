import { describe, expect, it } from 'vitest';
import { builtIn, cleanCards } from './cards';
import { START } from './data/custom-panel';

describe('cleanCards', () => {
  it('reads nothing out of what is not a list', () => {
    expect(cleanCards({ not: 'a list' })).toEqual([]);
  });

  it('moves the nine kinds of data from before onto the sources', () => {
    const cards = cleanCards([
      {
        key: 'a',
        w: 6,
        h: 2,
        config: { data: 'status', show: 'tiles', fields: ['speed'], only: {} },
      },
      { key: 'b', w: 8, h: 6, config: { data: 'location', show: 'map', fields: [], only: {} } },
      { key: 'c', w: 4, h: 5, config: { data: 'tasks', show: 'table', fields: [], only: {} } },
    ]);
    // In reading order now: the 4-wide card fits beside the first, above the 8-wide one.
    expect(cards.map((c) => [c.key, c.config.data, c.config.show])).toEqual([
      ['a', 'info', 'list'],
      ['c', 'tasks', 'table'],
      ['b', 'info', 'map'],
    ]);
    // Saved in the same twelve columns: sizes kept.
    expect(cards.map((c) => [c.w, c.h])).toEqual([
      [6, 2],
      [4, 5],
      [8, 6],
    ]);
  });

  it('carries the first layouts onto the presets that replaced their widgets', () => {
    const cards = cleanCards([
      { key: 'driven', w: 3, h: 2 },
      { key: 'track', w: 8, h: 6 },
      { key: 'gone', w: 3, h: 2 },
    ]);
    expect(cards.map((c) => c.config.data)).toEqual(['events', 'info']);
    expect(cards[0]?.config).toMatchObject({ show: 'number' });
    expect(cards[0]?.config.widget?.query?.source).toBe('trips');
  });

  it('moves a custom card onto the data its question reads, keeping the question', () => {
    const custom = (key: string, source: string, show: string) => ({
      key,
      w: 1,
      h: 1,
      config: {
        data: 'custom',
        show,
        fields: [],
        only: {},
        title: key,
        widget: { ...START, query: { ...START.query!, source } },
      },
    });
    const cards = cleanCards([
      custom('trips', 'trips', 'bars'),
      custom('clips', 'media', 'line'),
      custom('health', 'health', 'number'),
    ]);
    expect(cards.map((c) => [c.config.data, c.config.show, c.config.title])).toEqual([
      ['events', 'bars', 'trips'],
      ['video', 'bars', 'clips'],
      ['events', 'number', 'health'],
    ]);
    expect(cards.map((c) => c.config.widget?.query?.source)).toEqual(['trips', 'media', 'health']);
  });

  it('leaves the cards of the model as they were saved', () => {
    const card = (data: string, show: string, only = {}) => ({
      key: `${data}-${show}`,
      w: 1,
      h: 1,
      config: { data, show, fields: [], only, compare: 'month' },
    });
    const cards = cleanCards([
      card('video', 'library', { camera: ['1'] }),
      card('sensors', 'line'),
      card('sensors', 'chart'),
    ]);
    expect(cards.map((c) => c.config.show)).toEqual(['library', 'line', 'line']);
    expect(cards[0]?.config.only).toEqual({ camera: ['1'] });
    expect(cards[1]?.config).toMatchObject({ widget: { view: { field: 'value' } } });
    expect(cards[1]?.config.compare).toBeUndefined();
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

  it('makes an events card of nothing but tasks a tasks card, and drops tasks from a mix', () => {
    const one = (key: string, kind: string[]) => ({
      key,
      w: 3,
      h: 4,
      config: { data: 'events', show: 'list', fields: [], only: { kind } },
    });
    const cards = cleanCards([one('a', ['task']), one('b', ['trip', 'task'])]);
    expect(cards.map((c) => [c.config.data, c.config.only.kind])).toEqual([
      ['tasks', []],
      ['events', ['trip']],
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

  it('places every built-in card on whole grid lines', () => {
    expect(builtIn().every((c) => Number.isInteger(c.x) && Number.isInteger(c.y))).toBe(true);
  });
});
