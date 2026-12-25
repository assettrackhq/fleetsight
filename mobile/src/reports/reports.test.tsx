import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { Measurement, ReportResult, ResultColumn, ViewKind } from '@/api/schema';
import { EMPTY_PICK, runBody, toggleId } from './body';
import { cellText } from './cells';
import { exportFailure, exportFilename, exportReport, fetchExport, saveExportFile } from './export';
import { PERIOD_PRESETS, periodRange } from './period';
import { ResultTable, ResultView, VIEW_RENDER } from './render';

const fsProbe = vi.hoisted(() => ({
  failWrite: false,
  files: [] as Array<{ uri: string; exists: boolean }>,
}));
vi.mock('expo-file-system', () => {
  const path = (parent: string | { uri: string }, name?: string) => {
    const base = typeof parent === 'string' ? parent : parent.uri;
    return name ? `${base}/${name}` : base;
  };
  return {
    Directory: class {
      uri: string;
      exists = false;
      constructor(parent: string | { uri: string }, name?: string) {
        this.uri = path(parent, name);
      }
      create() {
        this.exists = true;
      }
    },
    File: class {
      uri: string;
      exists = false;
      constructor(parent: string | { uri: string }, name?: string) {
        this.uri = path(parent, name);
        fsProbe.files.push(this);
      }
      create() {
        this.exists = true;
      }
      delete() {
        this.exists = false;
      }
      async write() {
        this.exists = true;
        if (fsProbe.failWrite) throw new Error('disk full');
      }
    },
    Paths: { cache: 'file:///cache' },
  };
});
vi.mock('react-native', () => ({ Share: { share: vi.fn() }, View: 'div', ScrollView: 'div' }));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { xs: 2, sm: 4, md: 8, xl: 16 },
  useTheme: () => ({ c: { border: '#ddd' } }),
}));
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Card: box,
    Bars: () => <div data-bars="true" />,
    Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  };
});

const METRIC: Measurement = { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' };
const fetched = vi.fn<typeof fetch>();

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));
beforeEach(() => vi.stubGlobal('fetch', fetched));
afterEach(() => {
  fetched.mockReset();
  fsProbe.failWrite = false;
  fsProbe.files.length = 0;
  vi.unstubAllGlobals();
});

const source = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

const result = (over: Partial<ReportResult> = {}): ReportResult => ({
  columns: [
    { key: 'unit', label: 'Unit', shape: 'text' },
    { key: 'km', label: 'Distance', align: 'right', shape: 'km' },
  ],
  rows: [
    { unit: 'Van 1', km: 4.25 },
    { unit: '', km: 0 },
  ],
  totals: { unit: '', km: 4.25 },
  ranAt: '2026-12-25T10:00:00.000Z',
  credits: [{ text: 'Based on weather', source: 'https://example.test', licence: 'CC-BY' }],
  ...over,
});

describe('report request body and period', () => {
  it('sends the saved report id and local inclusive days, never a spec', () => {
    const body = runBody('r1', '2026-12-19', '2026-12-25', { unitIds: [], groupIds: [] });
    expect(body).toEqual({ reportId: 'r1', from: '2026-12-19', to: '2026-12-25' });
    expect(body).not.toHaveProperty('spec');
    expect(Object.keys(body).sort()).toEqual(['from', 'reportId', 'to']);
  });

  it('includes picked units and groups in order without repeats', () => {
    let ids = toggleId([], 'u1', true);
    ids = toggleId(ids, 'u2', true);
    ids = toggleId(ids, 'u1', true);
    expect(ids).toEqual(['u1', 'u2']);
    ids = toggleId(ids, 'u1', false);
    expect(ids).toEqual(['u2']);
    expect(runBody('r1', '2026-01-01', '2026-01-02', { ...EMPTY_PICK, groupIds: ['g2'] })).toEqual({
      reportId: 'r1',
      from: '2026-01-01',
      to: '2026-01-02',
      groupIds: ['g2'],
    });
  });

  it('builds local presets with both days inclusive across a DST change', () => {
    expect(PERIOD_PRESETS.map((p) => p.key)).toEqual(['today', 'yesterday', 'week', 'month']);
    expect(periodRange('today', 'Europe/Berlin', '2026-03-29')).toEqual({
      from: '2026-03-29',
      to: '2026-03-29',
    });
    expect(periodRange('yesterday', 'Europe/Berlin', '2026-03-29')).toEqual({
      from: '2026-03-28',
      to: '2026-03-29',
    });
    expect(periodRange('week', 'Europe/Berlin', '2026-03-30')).toEqual({
      from: '2026-03-24',
      to: '2026-03-30',
    });
    expect(periodRange('month', 'Europe/Berlin', '2026-03-30')).toEqual({
      from: '2026-03-01',
      to: '2026-03-30',
    });
  });
});

describe('report cells cover every contract column shape', () => {
  it('formats each shape, and keeps empty distinct from zero', () => {
    const col = (shape: ResultColumn['shape']): ResultColumn => ({
      key: 'v',
      label: 'V',
      shape,
      align: shape === 'text' ? undefined : 'right',
    });
    expect(cellText('', col('text'), METRIC)).toBe('');
    expect(cellText(0, col('int'), METRIC)).toBe('0');
    expect(cellText(2, col('int'), METRIC)).toBe('2');
    expect(cellText(1.25, col('num1'), METRIC)).toBe('1.3');
    expect(cellText(0.5, col('min'), METRIC)).toBe('0m');
    expect(cellText(65, col('min'), METRIC)).toBe('1 h 5 min');
    expect(cellText('2026-12-25 09:30', col('stamp'), METRIC, 'UTC')).toContain('09:30');
    expect(cellText(4.25, col('km'), METRIC)).toBe('4.3 km');
    expect(cellText(12, col('kmh'), METRIC)).toBe('12 km/h');
    expect(cellText(20, col('celsius'), METRIC)).toBe('20 °C');
    expect(cellText(2.5, col('hours'), METRIC)).toBe('2.5 h');
    expect(cellText(90, col('sec'), METRIC)).toBe('2 min');
    expect(cellText(1500, col('bytes'), METRIC)).toBe('1.5 kB');
    expect(cellText(undefined, col('text'), METRIC)).toBe('—');
    expect(col('text')).toBeDefined();
  });
});

describe('one renderer covers every generated view kind', () => {
  it('declares a chart or table fallback for every kind in the generated ViewKind', () => {
    const generated = source('../api/schema.ts').match(/export type ViewKind = ([^;]+);/)?.[1];
    expect(generated).toBeTruthy();
    const kinds = [...(generated ?? '').matchAll(/'([^']+)'/g)]
      .map((m) => m[1])
      .filter((v): v is string => Boolean(v));
    expect(kinds).toContain('stack');
    expect(Object.keys(VIEW_RENDER).sort()).toEqual([...kinds].sort());
    for (const kind of kinds) {
      expect(['chart', 'table']).toContain(VIEW_RENDER[kind as ViewKind]);
    }
  });

  it('draws every kind and keeps a readable table alternative beside every chart', () => {
    const kinds = Object.keys(VIEW_RENDER) as ViewKind[];
    for (const kind of kinds) {
      const markup = renderToStaticMarkup(
        <ResultView result={result()} kind={kind} units={METRIC} />,
      );
      for (const column of result().columns) expect(markup).toContain(column.label);
      expect(markup).toContain('Van 1');
      expect(markup).toContain('Totals');
      expect(markup).toContain('Based on weather · https://example.test · CC-BY');
      if (VIEW_RENDER[kind] === 'chart') {
        expect(markup).toContain('Table alternative');
        expect(markup).toContain('Report result table');
      } else {
        expect(markup).not.toContain('Table alternative');
      }
    }
  });

  it('shows no-rows text for an empty result and renders every long-table row', () => {
    const empty = renderToStaticMarkup(
      <ResultTable result={result({ rows: [], totals: null })} units={METRIC} />,
    );
    expect(empty).toContain('No rows in this period.');
    const long = result({
      rows: Array.from({ length: 120 }, (_, i) => ({ unit: `Unit ${i}`, km: i })),
    });
    const markup = renderToStaticMarkup(<ResultTable result={long} units={METRIC} />);
    expect(markup).toContain('Unit 0');
    expect(markup).toContain('Unit 119');
  });
});

describe('report native export', () => {
  const exact = new TextEncoder().encode('unit,km\nVan 1,4.3\n');

  it('keeps exact bytes and filename, saving before sharing and cleaning up', async () => {
    fetched.mockResolvedValue(
      new Response(exact, {
        status: 200,
        headers: {
          'content-disposition': 'attachment; filename="report.csv"',
          'content-length': String(exact.byteLength),
        },
      }),
    );
    const order: string[] = [];
    const save = vi.fn(async (bytes: Uint8Array, filename: string) => {
      order.push('save');
      expect(bytes).toEqual(exact);
      expect(filename).toBe('report.csv');
      return { uri: 'file:///cache/report.csv', remove: () => order.push('remove') };
    });
    const share = vi.fn(async (uri: string) => {
      order.push('share');
      expect(uri).toBe('file:///cache/report.csv');
    });
    const body = runBody('r1', '2026-12-19', '2026-12-25');
    const file = await exportReport('https://fleet.test', body, 'csv', { save, share });
    expect(file.bytes).toEqual(exact);
    expect(file.filename).toBe('report.csv');
    expect(order).toEqual(['save', 'share', 'remove']);
    expect(fetched).toHaveBeenCalledOnce();
    const [url, init] = fetched.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://fleet.test/v1/reports/run?format=csv');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(body);
    expect(JSON.parse(String(init?.body))).not.toHaveProperty('spec');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('keeps markdown bytes and the server attachment name', async () => {
    const md = '# Report\n\n| unit |\n| --- |\n';
    fetched.mockResolvedValue(
      new Response(md, {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="report.md"' },
      }),
    );
    const save = vi.fn(async (bytes: Uint8Array) => {
      expect(new TextDecoder().decode(bytes)).toBe(md);
      return { uri: 'file:///cache/report.md', remove: vi.fn() };
    });
    const share = vi.fn(async () => {});
    const file = await exportReport(
      'https://fleet.test',
      runBody('r1', '2026-01-01', '2026-01-01'),
      'md',
      { save, share },
    );
    expect(file.filename).toBe('report.md');
    expect(save).toHaveBeenCalledOnce();
    expect(share).toHaveBeenCalledOnce();
  });

  it('parses only safe attachment names and falls back by format', () => {
    expect(exportFilename('attachment; filename="report.csv"', 'csv')).toBe('report.csv');
    expect(exportFilename("attachment; filename*=UTF-8''report.md", 'md')).toBe('report.md');
    expect(exportFilename('attachment; filename="../secret.txt"', 'csv')).toBe('report.csv');
    expect(exportFilename(null, 'md')).toBe('report.md');
  });

  it('leaves no file and never shares when the request fails or is cut short', async () => {
    fetched.mockResolvedValue(Response.json({ error: 'bad day' }, { status: 400 }));
    const save = vi.fn();
    const share = vi.fn();
    await expect(
      exportReport('https://fleet.test', runBody('r1', '2026-01-01', '2026-01-01'), 'csv', {
        save,
        share,
      }),
    ).rejects.toMatchObject({ status: 400, message: 'Bad day' });
    expect(save).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
    const reason = new ApiError(400, 'Bad day');
    expect(exportFailure(reason)).toBe('Bad day');

    fetched.mockResolvedValue(
      new Response('short', { status: 200, headers: { 'content-length': '10' } }),
    );
    await expect(
      fetchExport('https://fleet.test', runBody('r1', '2026-01-01', '2026-01-01'), 'csv'),
    ).rejects.toThrow('The connection ended before the whole file arrived.');
    expect(save).not.toHaveBeenCalled();
  });

  it('removes a partial file when writing the export fails', async () => {
    fsProbe.failWrite = true;
    await expect(saveExportFile(exact, 'report.csv')).rejects.toThrow('disk full');
    const file = fsProbe.files.find((one) => one.uri.endsWith('/report.csv'));
    expect(file).toBeDefined();
    expect(file?.exists).toBe(false);
  });

  it('does not share when saving fails and removes the file when sharing fails', async () => {
    fetched.mockResolvedValue(new Response('a,b\n', { status: 200 }));
    const share = vi.fn();
    await expect(
      exportReport('https://fleet.test', runBody('r1', '2026-01-01', '2026-01-01'), 'csv', {
        save: async () => {
          throw new Error('disk full');
        },
        share,
      }),
    ).rejects.toThrow('disk full');
    expect(share).not.toHaveBeenCalled();

    const remove = vi.fn();
    await expect(
      exportReport('https://fleet.test', runBody('r1', '2026-01-01', '2026-01-01'), 'csv', {
        save: async () => ({ uri: 'file:///cache/report.csv', remove }),
        share: async () => {
          throw new Error('sheet closed');
        },
      }),
    ).rejects.toThrow('sheet closed');
    expect(remove).toHaveBeenCalledOnce();
  });
});
