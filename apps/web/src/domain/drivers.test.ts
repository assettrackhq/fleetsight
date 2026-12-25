import { describe, expect, it } from 'vitest';
import type { DriverList, DriverRow } from '@/api';
import { m } from '@/paraglide/messages.js';
import { readDriverPages } from './drivers';

const row = (id: string): DriverRow => ({
  driver: {
    id,
    name: `Driver ${id}`,
    employeeNumber: `E-${id}`,
    status: 'active',
    trackingSince: null,
    erasedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  current: { vehicleId: 'v1', vehicleName: 'Van 1' },
  groups: [{ id: 'g1', name: 'Night', deletedAt: null }],
});

const pageOf = (all: DriverRow[], page: number, pageSize: number): DriverList => ({
  drivers: all.slice((page - 1) * pageSize, page * pageSize),
  total: all.length,
  page,
  pageSize,
});

describe('the active driver choices', () => {
  it('reads every page past the first hundred and preserves the driver rows', async () => {
    const all = Array.from({ length: 130 }, (_, i) => row(`d${i + 1}`));
    const paths: string[] = [];
    const list = await readDriverPages('/drivers?status=active&pageSize=100', async (path) => {
      paths.push(path);
      const page = Number(new URL(path, 'https://routly.test').searchParams.get('page'));
      return pageOf(all, page, 100);
    });
    expect(paths).toEqual([
      '/drivers?status=active&pageSize=100&page=1',
      '/drivers?status=active&pageSize=100&page=2',
    ]);
    expect(list.drivers).toEqual(all);
    expect(list.total).toBe(130);
  });

  it('uses its page-one identity as page one and replaces the page for later requests', async () => {
    const all = Array.from({ length: 130 }, (_, i) => row(`d${i + 1}`));
    const base = '/drivers?status=active&pageSize=100&page=1';
    const paths: string[] = [];
    const list = await readDriverPages(base, async (path) => {
      paths.push(path);
      const page = Number(new URL(path, 'https://routly.test').searchParams.get('page'));
      return pageOf(all, page, 100);
    });
    expect(paths).toEqual([base, '/drivers?status=active&pageSize=100&page=2']);
    for (const [i, path] of paths.entries()) {
      expect(new URL(path, 'https://routly.test').searchParams.getAll('page')).toEqual([
        String(i + 1),
      ]);
    }
    expect(list.drivers).toEqual(all);
  });

  it('follows the page size the server actually answered with', async () => {
    const all = Array.from({ length: 65 }, (_, i) => row(`d${i + 1}`));
    const pages: number[] = [];
    const list = await readDriverPages('/drivers?status=active&pageSize=100', async (path) => {
      const page = Number(new URL(path, 'https://routly.test').searchParams.get('page'));
      pages.push(page);
      return pageOf(all, page, 30);
    });
    expect(pages).toEqual([1, 2, 3]);
    expect(list.drivers.map((one) => one.driver.id)).toEqual(all.map((one) => one.driver.id));
  });

  it('refuses an empty or repeated page instead of silently truncating the choices', async () => {
    const all = Array.from({ length: 130 }, (_, i) => row(`d${i + 1}`));
    const failed = expect(
      readDriverPages('/drivers?status=active&pageSize=100', async (path) => {
        const page = Number(new URL(path, 'https://routly.test').searchParams.get('page'));
        return page === 1 ? pageOf(all, 1, 100) : { drivers: [], total: 130, page, pageSize: 100 };
      }),
    ).rejects.toThrow(m.reports_error_drivers_incomplete());
    await failed;
  });
});
