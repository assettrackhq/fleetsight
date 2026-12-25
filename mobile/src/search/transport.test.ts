import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_FIXTURES } from '@/api/access.fixtures';
import { call, cancelRequests } from '@/api/client';
import type { Query } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { localMatches } from './reader';
import { searchTransport } from './transport';

const fetched = vi.fn<typeof fetch>();
const json = (body: unknown) => Response.json(body);
const paged = (
  key: 'drivers' | 'events' | 'media',
  values: object[],
  pageSize = LIMITS.searchPageSize,
  page = 1,
) => ({
  [key]: values,
  page,
  pageSize,
  total: values.length + 1,
});
const drivers = paged('drivers', [{ driver: { id: 'driver-1' }, current: null }]);
const events = paged('events', [{ event: { id: 'event-1' } }], LIMITS.searchPageSize, 2);
const media = paged('media', [{ id: 'media-1' }]);

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetched.mockReset();
  cancelRequests();
});

describe('typed search collections', () => {
  it('uses only real GET routes and never queries Drivers without the contract permission', async () => {
    const viewer = searchTransport(call, 'https://fleet.invalid', (action) =>
      ACCESS_FIXTURES.viewer.allowed.includes(action),
    );
    expect(await viewer('drivers', 'sam', new AbortController().signal)).toEqual({
      rows: [],
      more: false,
    });
    expect(fetched).not.toHaveBeenCalled();

    fetched.mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === '/v1/drivers') return json(drivers);
      if (path === '/v1/events') return json(events);
      if (path === '/v1/media') return json(media);
      throw new Error(`Unexpected route ${path}`);
    });
    const manager = searchTransport(call, 'https://fleet.invalid', () => true);
    await manager('drivers', ' sam ', new AbortController().signal);
    await manager('events', 'crash', new AbortController().signal, 2);
    await manager('media', 'camera', new AbortController().signal);
    const urls = fetched.mock.calls.map(([input]) => new URL(String(input)));
    expect(urls.map(({ pathname }) => pathname)).toEqual([
      '/v1/drivers',
      '/v1/events',
      '/v1/media',
    ]);
    expect(urls[0]?.searchParams.get('q')).toBe(' sam ');
    expect(urls[1]?.searchParams.get('q')).toBe('crash');
    expect(urls[1]?.searchParams.get('page')).toBe('2');
    expect(urls[2]?.searchParams.get('page')).toBe('1');
    for (const url of urls) {
      expect(url.searchParams.get('pageSize')).toBe(String(LIMITS.searchPageSize));
    }
  });

  it('filters the real unpaged lists on the phone with a bounded result', async () => {
    fetched.mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === '/v1/vehicles') {
        return json({
          vehicles: Array.from({ length: LIMITS.localSearchMatches + 1 }, (_, i) => ({
            id: `u-${i}`,
            name: i % 2 ? 'Van' : 'Bus',
            plate: `V-${i}`,
            ident: `van-${i}`,
          })),
        });
      }
      if (path === '/v1/reports/saved') {
        return json({
          reports: [
            { id: 'r1', name: 'Fuel use', lastRunAt: null },
            { id: 'r2', name: 'Mileage', lastRunAt: null },
          ],
        });
      }
      throw new Error(`Unexpected route ${path}`);
    });
    const search = searchTransport(call, 'https://fleet.invalid', () => false);
    const units = await search('units', 'VAN', new AbortController().signal);
    const reports = await search('reports', 'fuel', new AbortController().signal);
    expect(units.rows).toHaveLength(LIMITS.localSearchMatches);
    expect(units.more).toBe(false);
    expect(reports.rows.map(({ id }) => id)).toEqual(['r1']);
    expect(fetched.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
      '/v1/vehicles',
      '/v1/reports/saved',
    ]);
  });

  it('never treats an empty page or an oversized answer as another successful page', async () => {
    fetched.mockImplementation(async () => json(paged('drivers', [])));
    const search = searchTransport(call, 'https://fleet.invalid', () => true);
    expect((await search('drivers', 'none', new AbortController().signal)).more).toBe(false);
    fetched.mockImplementation(async () =>
      json({
        drivers: [{ id: 'one' }, { id: 'two' }],
        page: 1,
        pageSize: 1,
        total: 2,
      }),
    );
    await expect(search('drivers', 'bad', new AbortController().signal)).rejects.toThrow(
      'invalid page',
    );
  });
});

/** These two collections do not gain a global q by accident or a new server route. */
// @ts-expect-error the vehicles collection is local-only.
const vehicleSearch: Query<'/v1/vehicles'> = { q: 'van' };
// @ts-expect-error saved reports are local-only too.
const reportSearch: Query<'/v1/reports/saved'> = { q: 'fuel' };
const driverSearch: Query<'/v1/drivers'> = { q: 'driver' };
expect(vehicleSearch ?? reportSearch ?? driverSearch).toBeDefined();

it('matches across whole fields, case-insensitively and with nullable identifiers', () => {
  expect(localMatches('abc', null, 'xxABCxx')).toBe(true);
  expect(localMatches('abc', null, 'aAbBcC')).toBe(false);
  expect(localMatches('123', 'abc', null)).toBe(false);
});
