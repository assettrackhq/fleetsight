import { describe, expect, it } from 'vitest';
import { appended, hasMore, mayAdvance } from './paging';

const keyOf = (row: { id: string }) => row.id;
const rows = (...ids: string[]) => ids.map((id) => ({ id }));

describe('appended', () => {
  it('replaces what is held with page one', () => {
    expect(appended(rows('a', 'b'), 1, rows('c'), keyOf)).toEqual(rows('c'));
  });

  it('adds a later page without the rows already held, in order', () => {
    expect(appended(rows('a', 'b'), 2, rows('b', 'c'), keyOf)).toEqual(rows('a', 'b', 'c'));
  });

  it('leaves the held list as it was', () => {
    const held = rows('a');
    appended(held, 2, rows('b'), keyOf);
    expect(held).toEqual(rows('a'));
  });
});

describe('the end of the list', () => {
  it('has more only while fewer rows are held than the answer counts', () => {
    expect(hasMore(null, 0)).toBe(false);
    expect(hasMore({ page: 1, total: 3 }, 2)).toBe(true);
    expect(hasMore({ page: 2, total: 3 }, 3)).toBe(false);
  });

  it('steps on only from the page that was asked for', () => {
    expect(mayAdvance(null, 1)).toBe(false);
    expect(mayAdvance({ page: 1, total: 9 }, 2)).toBe(false);
    expect(mayAdvance({ page: 2, total: 9 }, 2)).toBe(true);
  });
});
