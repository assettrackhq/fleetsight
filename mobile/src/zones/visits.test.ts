import { describe, expect, test } from 'vitest';
import { LIMITS } from '@/config/limits';
import { visitQuery } from './visits';

describe('zone visit query', () => {
  test('asks for one page with no date window or search when no filter is chosen', () => {
    expect(
      visitQuery({ page: 1, pageSize: LIMITS.pageSize, day: null, zone: 'UTC', q: '' }),
    ).toEqual({ page: '1', pageSize: String(LIMITS.pageSize) });
  });

  test('a local day sends the inclusive ISO window for that calendar day', () => {
    expect(
      visitQuery({
        page: 1,
        pageSize: 25,
        day: '2026-06-15',
        zone: 'Europe/Berlin',
        q: '',
      }),
    ).toEqual({
      page: '1',
      pageSize: '25',
      from: '2026-06-14T22:00:00.000Z',
      to: '2026-06-15T21:59:59.999Z',
    });
  });

  test('clock-change days keep their whole skipped or repeated hour inclusive', () => {
    expect(
      visitQuery({
        page: 1,
        pageSize: 25,
        day: '2026-03-29',
        zone: 'Europe/Berlin',
        q: '',
      }),
    ).toEqual({
      page: '1',
      pageSize: '25',
      from: '2026-03-28T23:00:00.000Z',
      to: '2026-03-29T21:59:59.999Z',
    });
    expect(
      visitQuery({
        page: 1,
        pageSize: 25,
        day: '2026-10-25',
        zone: 'Europe/Berlin',
        q: '',
      }),
    ).toEqual({
      page: '1',
      pageSize: '25',
      from: '2026-10-24T22:00:00.000Z',
      to: '2026-10-25T22:59:59.999Z',
    });
  });

  test('search text is trimmed, omitted when empty and kept on later pages with the date window', () => {
    expect(
      visitQuery({
        page: 3,
        pageSize: 25,
        day: '2026-12-25',
        zone: 'UTC',
        q: '  Ada  ',
      }),
    ).toEqual({
      page: '3',
      pageSize: '25',
      from: '2026-12-25T00:00:00.000Z',
      to: '2026-12-25T23:59:59.999Z',
      q: 'Ada',
    });
    expect(visitQuery({ page: 2, pageSize: 25, day: null, zone: 'UTC', q: '   ' })).toEqual({
      page: '2',
      pageSize: '25',
    });
  });
});
