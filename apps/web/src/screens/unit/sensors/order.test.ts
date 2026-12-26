import { describe, expect, it } from 'vitest';
import { movedBy, placed } from './order';

type Row = { id: string; type: string; template?: unknown };

const rows = (): Row[] => [
  { id: 't', type: 'custom', template: { id: 'tpl', name: 'T' } },
  { id: 'a', type: 'custom' },
  { id: 'b', type: 'custom' },
  { id: 'c', type: 'mileage' },
  { id: 's', type: 'system' },
];

const ids = (all: Row[] | null) => all?.map((s) => s.id);

describe('movedBy', () => {
  it('moves a movable sensor one place up or down among the movable ones', () => {
    expect(ids(movedBy(rows(), 'b', -1))).toEqual(['t', 'b', 'a', 'c', 's']);
    expect(ids(movedBy(rows(), 'a', 1))).toEqual(['t', 'b', 'a', 'c', 's']);
    expect(ids(movedBy(rows(), 'b', 1))).toEqual(['t', 'a', 'c', 'b', 's']);
  });

  it('stops at the ends and ignores template and system sensors', () => {
    expect(movedBy(rows(), 'a', -1)).toBeNull();
    expect(movedBy(rows(), 'c', 1)).toBeNull();
    expect(movedBy(rows(), 't', 1)).toBeNull();
    expect(movedBy(rows(), 's', -1)).toBeNull();
  });
});

describe('movedBy past sensors the list leaves out', () => {
  const seen = (s: Row) => s.id !== 'b';

  it('takes one step past the next one shown, and leaves the hidden one in the order', () => {
    expect(ids(movedBy(rows(), 'a', 1, seen))).toEqual(['t', 'b', 'c', 'a', 's']);
    expect(ids(movedBy(rows(), 'c', -1, seen))).toEqual(['t', 'c', 'a', 'b', 's']);
  });

  it('stops where only hidden ones are left', () => {
    expect(movedBy(rows(), 'a', 1, (s) => s.id === 'a')).toBeNull();
  });
});

describe('placed', () => {
  it('drops before or after a row, including after the last movable one', () => {
    expect(ids(placed(rows(), 'c', 'a', false))).toEqual(['t', 'c', 'a', 'b', 's']);
    expect(ids(placed(rows(), 'a', 'b', true))).toEqual(['t', 'b', 'a', 'c', 's']);
    expect(ids(placed(rows(), 'a', 'c', true))).toEqual(['t', 'b', 'c', 'a', 's']);
  });

  it('leaves the list alone for a drop on itself, nowhere it already is, or a fixed row', () => {
    expect(placed(rows(), 'a', 'a', true)).toBeNull();
    expect(placed(rows(), 'a', 'b', false)).toBeNull();
    expect(placed(rows(), 'a', 't', true)).toBeNull();
    expect(placed(rows(), 'a', 's', false)).toBeNull();
    expect(placed(rows(), 't', 'a', false)).toBeNull();
  });
});
