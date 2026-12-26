import { expect, test } from 'vitest';
import type { UnitCommands } from '@/api';
import { pageView } from './paging';

const list = (page: number, total = 120, pageSize = 50): UnitCommands => ({
  commands: [],
  waiting: [],
  waitingLimit: 10,
  total,
  page,
  pageSize,
});

test('a page whose answer has not landed loads instead of showing the previous rows', () => {
  const waiting = pageView(list(1), 2, null);
  expect(waiting).toMatchObject({ pages: 3, shownPage: 2, rows: null, loading: true });
});

test('a failed page is an error state, not an endless loading state', () => {
  expect(pageView(null, 1, null)).toMatchObject({ rows: null, loading: true });
  expect(pageView(null, 1, 'down')).toMatchObject({ rows: null, loading: false });
  expect(pageView(list(1), 2, 'down')).toMatchObject({ rows: null, loading: false });
});

test('the answer for the page on screen is what the table draws', () => {
  expect(pageView(list(2), 2, null)).toMatchObject({
    pages: 3,
    shownPage: 2,
    rows: [],
    loading: false,
    clampTo: null,
  });
});

test('a page past the end clamps back to the last page', () => {
  expect(pageView(list(5), 5, null)).toMatchObject({
    pages: 3,
    shownPage: 3,
    rows: null,
    loading: true,
    clampTo: 3,
  });
  expect(pageView(list(1, 0), 1, null)).toMatchObject({
    pages: 1,
    shownPage: 1,
    rows: [],
    loading: false,
    clampTo: null,
  });
});
