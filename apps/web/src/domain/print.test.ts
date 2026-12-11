import { describe, expect, it } from 'vitest';
import type { RanWidget, WidgetLayout } from '@/api';
import { SHEET_ROWS, sheets } from './print';

const at = (id: string, layout: WidgetLayout): RanWidget => ({
  id,
  layout,
  view: { kind: 'number', field: 'rows' },
});
const ids = (pages: RanWidget[][]) => pages.map((page) => page.map((one) => one.id));

describe('sheets', () => {
  it('has no pages for no widgets', () => {
    expect(sheets([])).toEqual([]);
  });

  it('keeps a screen that fits on one sheet', () => {
    const pages = sheets([
      at('a', { x: 0, y: 0, w: 6, h: 4 }),
      at('b', { x: 6, y: 0, w: 6, h: 4 }),
    ]);
    expect(ids(pages)).toEqual([['a', 'b']]);
  });

  it('starts a new sheet rather than cutting a widget in half', () => {
    const pages = sheets([
      at('a', { x: 0, y: 0, w: 12, h: 6 }),
      at('b', { x: 0, y: 6, w: 12, h: 4 }),
    ]);
    expect(ids(pages)).toEqual([['a'], ['b']]);
  });

  it('puts the grid of each page back at the top', () => {
    const [, second] = sheets([
      at('a', { x: 0, y: 0, w: 12, h: 6 }),
      at('b', { x: 0, y: 6, w: 12, h: 4 }),
    ]);
    expect(second![0]!.layout).toEqual({ x: 0, y: 0, w: 12, h: 4 });
  });

  it('reads top to bottom, then left to right', () => {
    const pages = sheets([
      at('c', { x: 6, y: 4, w: 6, h: 2 }),
      at('a', { x: 0, y: 0, w: 6, h: 4 }),
      at('b', { x: 6, y: 0, w: 6, h: 4 }),
    ]);
    expect(ids(pages)).toEqual([['a', 'b', 'c']]);
  });

  it('shortens a widget taller than a sheet, because paper has no scrollbar', () => {
    const [page] = sheets([at('a', { x: 0, y: 0, w: 12, h: 20 })]);
    const only = page![0]!;
    expect(only.layout?.h).toBe(SHEET_ROWS);
  });

  it('stacks widgets that carry no layout, one under the next', () => {
    const pages = sheets([
      { id: 'a', view: { kind: 'table' } },
      { id: 'b', view: { kind: 'table' } },
      { id: 'c', view: { kind: 'table' } },
    ] as RanWidget[]);
    expect(ids(pages)).toEqual([['a', 'b'], ['c']]);
  });

  it('loses no widget however the rows are cut', () => {
    const many = Array.from({ length: 11 }, (_, i) => at(`w${i}`, { x: 0, y: i * 3, w: 12, h: 3 }));
    for (const rows of [2, 3, 4, 8, 20]) {
      expect(sheets(many, rows).flat()).toHaveLength(many.length);
    }
  });
});
