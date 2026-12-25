import type { ReactElement } from 'react';
import type { ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriverList, DriverRow } from '@/api';

const TACHO_PATH = '/drivers?status=active&pageSize=100';
const all: DriverRow[] = Array.from({ length: 130 }, (_, i) => {
  const id = `d${i + 1}`;
  return {
    driver: {
      id,
      name: `Driver ${i + 1}`,
      employeeNumber: `E-${id}`,
      status: 'active',
      trackingSince: null,
      erasedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    current: null,
    groups: [],
  };
});

const pageOf = (page: number): DriverList => ({
  drivers: all.slice((page - 1) * 100, page * 100),
  total: all.length,
  page,
  pageSize: 100,
});
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

type Seen = {
  tacho: number | null;
  scope: number;
  scopeError: string | null;
};

type Harness = {
  act: (callback: () => Promise<void> | void) => Promise<void>;
  create: (element: ReactElement) => ReactTestRenderer;
  seen: Seen;
  tacho: ReactElement;
  scope: ReactElement;
};

function TachoProbe({ useLoad, seen }: { useLoad: typeof import('@/api').useLoad; seen: Seen }) {
  const { data } = useLoad<DriverList>(TACHO_PATH);
  seen.tacho = data?.drivers.length ?? null;
  return null;
}

function ScopeProbe({
  useDrivers,
  seen,
}: {
  useDrivers: typeof import('./drivers').useDrivers;
  seen: Seen;
}) {
  const { drivers, error } = useDrivers();
  seen.scope = drivers.length;
  seen.scopeError = error;
  return null;
}

async function harness(): Promise<Harness> {
  const React = await import('react');
  const TestRenderer = await import('react-test-renderer');
  const { useLoad } = await import('@/api');
  const { useDrivers } = await import('./drivers');
  const seen: Seen = { tacho: null, scope: 0, scopeError: null };
  return {
    act: (callback) =>
      TestRenderer.act(async () => {
        await callback();
      }),
    create: (element) => TestRenderer.create(element),
    seen,
    tacho: React.createElement(TachoProbe, { useLoad, seen }),
    scope: React.createElement(ScopeProbe, { useDrivers, seen }),
  };
}

async function until(act: Harness['act'], ready: () => boolean) {
  for (let i = 0; i < 100; i += 1) {
    if (ready()) return;
    await act(() => new Promise<void>((done) => setTimeout(done, 0)));
  }
  throw new Error('timed out waiting for the driver load');
}

const driverCalls = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls
    .map(([input]) => String(input))
    .filter((path) => path.startsWith('/v1/drivers?'))
    .map((path) => new URL(path, 'https://routly.test'));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('the driver scope cache identity', () => {
  it('does not reuse a fresh Tacho one-page answer for the multi-page picker', async () => {
    const h = await harness();
    const fetch = vi.fn(async (input: string) => {
      const url = new URL(input, 'https://routly.test');
      if (url.pathname === '/v1/driver-groups') return json({ groups: [] });
      if (url.pathname === '/v1/drivers') {
        return json(pageOf(Number(url.searchParams.get('page') ?? '1')));
      }
      throw new Error(`unexpected ${url.pathname}`);
    });
    vi.stubGlobal('fetch', fetch);

    let tacho!: ReactTestRenderer;
    await h.act(() => {
      tacho = h.create(h.tacho);
    });
    await until(h.act, () => h.seen.tacho === 100);

    let scope!: ReactTestRenderer;
    await h.act(() => {
      scope = h.create(h.scope);
    });
    await until(h.act, () => h.seen.scope === 130 && h.seen.scopeError === null);

    const calls = driverCalls(fetch);
    expect(calls).toHaveLength(3);
    expect(calls.some((url) => !url.searchParams.has('page'))).toBe(true);
    const paged = calls.filter((url) => url.searchParams.has('page'));
    expect(paged.map((url) => url.searchParams.get('page'))).toEqual(['1', '2']);
    for (const url of paged) {
      expect(url.searchParams.getAll('page')).toHaveLength(1);
      expect(url.searchParams.get('status')).toBe('active');
      expect(url.searchParams.get('pageSize')).toBe('100');
    }

    await h.act(() => {
      scope.unmount();
      tacho.unmount();
    });
  });

  it('does not let an in-flight one-page Tacho query stand in for the picker pages', async () => {
    const h = await harness();
    let releaseTacho!: () => void;
    const tachoGate = new Promise<void>((resolve) => {
      releaseTacho = resolve;
    });
    const fetch = vi.fn(async (input: string) => {
      const url = new URL(input, 'https://routly.test');
      if (url.pathname === '/v1/driver-groups') return json({ groups: [] });
      if (url.pathname === '/v1/drivers') {
        if (!url.searchParams.has('page')) {
          await tachoGate;
          return json(pageOf(1));
        }
        return json(pageOf(Number(url.searchParams.get('page'))));
      }
      throw new Error(`unexpected ${url.pathname}`);
    });
    vi.stubGlobal('fetch', fetch);

    let tacho!: ReactTestRenderer;
    await h.act(() => {
      tacho = h.create(h.tacho);
    });
    await until(
      h.act,
      () => driverCalls(fetch).filter((url) => !url.searchParams.has('page')).length === 1,
    );

    let scope!: ReactTestRenderer;
    await h.act(() => {
      scope = h.create(h.scope);
    });
    await until(h.act, () => h.seen.scope === 130 && h.seen.scopeError === null);
    expect(h.seen.tacho).toBeNull();

    const paged = driverCalls(fetch).filter((url) => url.searchParams.has('page'));
    expect(paged.map((url) => url.searchParams.get('page'))).toEqual(['1', '2']);

    releaseTacho();
    await until(h.act, () => h.seen.tacho === 100);
    const calls = driverCalls(fetch);
    expect(calls.filter((url) => !url.searchParams.has('page'))).toHaveLength(1);
    expect(calls.filter((url) => url.searchParams.has('page'))).toHaveLength(2);

    await h.act(() => {
      scope.unmount();
      tacho.unmount();
    });
  });
});
