import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { Measurement, ReportResult, ResultColumn, ViewKind } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { EMPTY_PICK, runBody, toggleId } from './body';
import { cellText } from './cells';
import { exportFailure, exportFilename, exportReport, fetchExport } from './export';
import { PERIOD_PRESETS, periodRange } from './period';
import { ResultTable, ResultView, VIEW_RENDER } from './render';

const fsProbe = vi.hoisted(() => ({
  failWrite: false,
  directories: new Set<string>(),
  files: [] as Array<{ uri: string; name: string; exists: boolean; bytes?: Uint8Array }>,
}));
const sharing = vi.hoisted(() => ({
  available: vi.fn<() => Promise<boolean>>(),
  share: vi.fn<(uri: string, options: object) => Promise<void>>(),
}));
vi.mock('expo-file-system', () => {
  const path = (parent: string | { uri: string }, name?: string) => {
    const base = typeof parent === 'string' ? parent : parent.uri;
    return name ? `${base}/${name}` : base;
  };
  class FakeFile {
    uri: string;
    name: string;
    constructor(parent: string | { uri: string }, name?: string) {
      this.uri = path(parent, name);
      this.name = name ?? this.uri.split('/').at(-1) ?? '';
    }
    get exists() {
      return Boolean(fsProbe.files.find((file) => file.uri === this.uri && file.exists));
    }
    create(options: { overwrite?: boolean } = {}) {
      const parent = this.uri.split('/').slice(0, -1).join('/');
      if (!fsProbe.directories.has(parent)) throw new Error('missing parent');
      const entry = fsProbe.files.find((file) => file.uri === this.uri);
      if (entry?.exists && !options.overwrite) throw new Error('already exists');
      if (entry) entry.exists = true;
      else fsProbe.files.push({ uri: this.uri, name: this.name, exists: true });
    }
    delete() {
      for (const file of fsProbe.files) {
        if (file.uri === this.uri) file.exists = false;
      }
    }
    writeSync(content: string) {
      let entry = fsProbe.files.find((file) => file.uri === this.uri);
      if (!entry) {
        entry = { uri: this.uri, name: this.name, exists: true };
        fsProbe.files.push(entry);
      }
      entry.exists = true;
      entry.bytes = new TextEncoder().encode(content);
    }
    textSync() {
      const entry = fsProbe.files.find((file) => file.uri === this.uri && file.exists);
      if (!entry?.bytes) throw new Error('missing file');
      return new TextDecoder().decode(entry.bytes);
    }
    async write(bytes: Uint8Array) {
      let entry = fsProbe.files.find((file) => file.uri === this.uri);
      if (!entry) {
        entry = { uri: this.uri, name: this.name, exists: false };
        fsProbe.files.push(entry);
      }
      entry.exists = true;
      entry.bytes = bytes;
      if (fsProbe.failWrite) throw new Error('disk full');
    }
  }
  return {
    Directory: class {
      uri: string;
      constructor(parent: string | { uri: string }, name?: string) {
        this.uri = path(parent, name);
      }
      get exists() {
        return fsProbe.directories.has(this.uri);
      }
      create(options: { idempotent?: boolean } = {}) {
        if (this.exists && !options.idempotent) throw new Error('already exists');
        fsProbe.directories.add(this.uri);
      }
      list() {
        return fsProbe.files
          .filter((file) => file.exists && file.uri.startsWith(`${this.uri}/`))
          .map((file) => new FakeFile(file.uri));
      }
    },
    File: FakeFile,
    Paths: { cache: { uri: 'file:///cache' } },
  };
});
vi.mock('expo-sharing', () => ({ isAvailableAsync: sharing.available, shareAsync: sharing.share }));
vi.mock('react-native', () => ({ View: 'div', ScrollView: 'div' }));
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
beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  sharing.available.mockResolvedValue(true);
  sharing.share.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  fetched.mockReset();
  fsProbe.failWrite = false;
  fsProbe.directories.clear();
  fsProbe.files.length = 0;
  sharing.available.mockReset();
  sharing.share.mockReset();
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
      to: '2026-03-28',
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

  it('hands the saved CSV URI and real MIME to the native sheet and retains it', async () => {
    vi.useFakeTimers();
    fetched.mockResolvedValue(
      new Response(exact, {
        status: 200,
        headers: {
          'content-disposition': 'attachment; filename="report.csv"',
          'content-length': String(exact.byteLength),
          'content-type': 'text/csv; charset=utf-8',
        },
      }),
    );
    const file = await exportReport(
      'https://fleet.test',
      runBody('r1', '2026-12-19', '2026-12-25'),
      'csv',
    );
    expect(file.bytes).toEqual(exact);
    expect(file.filename).toBe('report.csv');
    expect(fsProbe.directories.has('file:///cache/routly-shared')).toBe(true);
    expect(sharing.available).toHaveBeenCalledOnce();
    expect(sharing.share).toHaveBeenCalledOnce();
    const [uri, options] = sharing.share.mock.calls[0] ?? [];
    expect(uri).toMatch(/^file:\/\/\/cache\/routly-shared\/routly-\d+-\d+\.csv$/);
    expect(options).toEqual({ mimeType: 'text/csv', dialogTitle: 'report.csv' });
    const saved = fsProbe.files.find((one) => one.uri === uri);
    expect(saved?.exists).toBe(true);
    expect(saved?.bytes).toEqual(exact);
    await vi.advanceTimersByTimeAsync(LIMITS.shareFileRetentionMs - 1);
    expect(saved?.exists).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(saved?.exists).toBe(false);
  });

  it('hands Markdown to the native sheet with text/markdown and retains the URI', async () => {
    vi.useFakeTimers();
    const md = '# Report\n\n| unit |\n| --- |\n';
    fetched.mockResolvedValue(
      new Response(md, {
        status: 200,
        headers: {
          'content-disposition': 'attachment; filename="report.md"',
          'content-type': 'text/markdown; charset=utf-8',
        },
      }),
    );
    const file = await exportReport(
      'https://fleet.test',
      runBody('r1', '2026-01-01', '2026-01-01'),
      'md',
    );
    expect(file.filename).toBe('report.md');
    expect(sharing.share).toHaveBeenCalledOnce();
    const [uri, options] = sharing.share.mock.calls[0] ?? [];
    expect(uri).toMatch(/^file:\/\/\/cache\/routly-shared\/routly-\d+-\d+\.md$/);
    expect(options).toEqual({ mimeType: 'text/markdown', dialogTitle: 'report.md' });
    const saved = fsProbe.files.find((one) => one.uri === uri);
    expect(saved?.exists).toBe(true);
    expect(new TextDecoder().decode(saved?.bytes)).toBe(md);
  });

  it('hands header-only and zero-byte CSV answers as real files with text/csv', async () => {
    vi.useFakeTimers();
    const cases = [
      { body: 'Unit,Distance\r\n', length: '15' },
      { body: null, length: '0' },
    ] as const;
    for (const one of cases) {
      sharing.available.mockClear();
      sharing.share.mockClear();
      const expected = new TextEncoder().encode(one.body ?? '');
      fetched.mockResolvedValueOnce(
        new Response(one.body, {
          status: 200,
          headers: {
            'content-disposition': 'attachment; filename="report.csv"',
            'content-length': one.length,
            'content-type': 'text/csv; charset=utf-8',
          },
        }),
      );
      const file = await exportReport(
        'https://fleet.test',
        runBody('r1', '2026-01-01', '2026-01-01'),
        'csv',
      );
      expect(file.bytes).toEqual(expected);
      expect(file.filename).toBe('report.csv');
      expect(sharing.share).toHaveBeenCalledOnce();
      const [uri, options] = sharing.share.mock.calls[0] ?? [];
      expect(uri).toMatch(/^file:\/\/\/cache\/routly-shared\/routly-\d+-\d+\.csv$/);
      expect(options).toEqual({ mimeType: 'text/csv', dialogTitle: 'report.csv' });
      const saved = fsProbe.files.find((entry) => entry.uri === uri);
      expect(saved?.exists).toBe(true);
      expect(saved?.bytes).toEqual(expected);
    }
  });

  it('uses neutral handoff wording instead of claiming a successful share', () => {
    const screen = source('./Report.tsx');
    expect(screen).toMatch(/Handed \$\{exported\} to the system sheet/);
    expect(screen).not.toMatch(/Shared \$\{exported\}/);
  });

  it('keeps exact request bytes and body, writing the whole file before the sheet opens', async () => {
    vi.useFakeTimers();
    fetched.mockResolvedValue(
      new Response(exact, {
        status: 200,
        headers: {
          'content-disposition': 'attachment; filename="report.csv"',
          'content-length': String(exact.byteLength),
        },
      }),
    );
    let writtenBeforeSheet = false;
    sharing.share.mockImplementationOnce(async (uri: string) => {
      const saved = fsProbe.files.find((one) => one.uri === uri);
      writtenBeforeSheet = saved?.exists === true && saved.bytes !== undefined;
      expect(saved?.bytes).toEqual(exact);
    });
    const body = runBody('r1', '2026-12-19', '2026-12-25');
    const file = await exportReport('https://fleet.test', body, 'csv');
    expect(file.bytes).toEqual(exact);
    expect(file.filename).toBe('report.csv');
    expect(writtenBeforeSheet).toBe(true);
    const [uri] = sharing.share.mock.calls[0] ?? [];
    expect(fsProbe.files.find((one) => one.uri === uri)?.exists).toBe(true);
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
    vi.useFakeTimers();
    const md = '# Report\n\n| unit |\n| --- |\n';
    fetched.mockResolvedValue(
      new Response(md, {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="report.md"' },
      }),
    );
    const file = await exportReport(
      'https://fleet.test',
      runBody('r1', '2026-01-01', '2026-01-01'),
      'md',
    );
    expect(file.filename).toBe('report.md');
    const [uri] = sharing.share.mock.calls[0] ?? [];
    const saved = fsProbe.files.find((one) => one.uri === uri);
    expect(new TextDecoder().decode(saved?.bytes)).toBe(md);
  });

  it('parses only safe attachment names and falls back by format', () => {
    expect(exportFilename('attachment; filename="report.csv"', 'csv')).toBe('report.csv');
    expect(exportFilename("attachment; filename*=UTF-8''report.md", 'md')).toBe('report.md');
    expect(exportFilename('attachment; filename="../secret.txt"', 'csv')).toBe('report.csv');
    expect(exportFilename(null, 'md')).toBe('report.md');
  });

  it('leaves no file and never opens the sheet when the request fails or is cut short', async () => {
    fetched.mockResolvedValue(Response.json({ error: 'bad day' }, { status: 400 }));
    await expect(
      exportReport('https://fleet.test', runBody('r1', '2026-01-01', '2026-01-01'), 'csv'),
    ).rejects.toMatchObject({ status: 400, message: 'Bad day' });
    expect(sharing.share).not.toHaveBeenCalled();
    expect(fsProbe.files).toEqual([]);
    const reason = new ApiError(400, 'Bad day');
    expect(exportFailure(reason)).toBe('Bad day');

    fetched.mockResolvedValue(
      new Response('short', { status: 200, headers: { 'content-length': '10' } }),
    );
    await expect(
      fetchExport('https://fleet.test', runBody('r1', '2026-01-01', '2026-01-01'), 'csv'),
    ).rejects.toThrow('The connection ended before the whole file arrived.');
    expect(sharing.share).not.toHaveBeenCalled();
    expect(fsProbe.files).toEqual([]);
  });

  it('removes the created handoff file and never opens the sheet when writing fails', async () => {
    vi.useFakeTimers();
    fetched.mockResolvedValue(new Response(exact, { status: 200 }));
    fsProbe.failWrite = true;
    await expect(
      exportReport('https://fleet.test', runBody('r1', '2026-01-01', '2026-01-01'), 'csv'),
    ).rejects.toThrow('disk full');
    expect(sharing.share).not.toHaveBeenCalled();
    expect(fsProbe.files.length).toBeGreaterThan(0);
    expect(fsProbe.files.every((one) => !one.exists)).toBe(true);
  });

  it('removes the file when the sheet is unavailable or rejects opening', async () => {
    vi.useFakeTimers();
    fetched.mockResolvedValue(new Response('a,b\n', { status: 200 }));
    sharing.available.mockResolvedValueOnce(false);
    const unavailable = await exportReport(
      'https://fleet.test',
      runBody('r1', '2026-01-01', '2026-01-01'),
      'csv',
    ).catch((reason) => reason);
    expect(unavailable).toMatchObject({
      message: 'The system save or share sheet is unavailable.',
    });
    expect(exportFailure(unavailable)).toBe(
      'The system save or share sheet is unavailable. Nothing was saved or shared.',
    );
    expect(sharing.share).not.toHaveBeenCalled();
    expect(fsProbe.files.every((one) => !one.exists)).toBe(true);

    fetched.mockResolvedValue(new Response('a,b\n', { status: 200 }));
    sharing.share.mockRejectedValueOnce(new Error('sheet closed'));
    const closed = await exportReport(
      'https://fleet.test',
      runBody('r1', '2026-01-01', '2026-01-01'),
      'csv',
    ).catch((reason) => reason);
    expect(closed).toMatchObject({ message: 'sheet closed' });
    expect(exportFailure(closed)).toBe('sheet closed Nothing was saved or shared.');
    expect(fsProbe.files.every((one) => !one.exists)).toBe(true);
  });

  it('cancels before the file is created when the download is aborted', async () => {
    const controller = new AbortController();
    fetched.mockResolvedValue(new Response(exact, { status: 200 }));
    const failure = await exportReport(
      'https://fleet.test',
      runBody('r1', '2026-01-01', '2026-01-01'),
      'csv',
      { signal: controller.signal, progress: () => controller.abort() },
    ).catch((reason) => reason);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).cancelled).toBe(true);
    expect(exportFailure(failure)).toBe('Export cancelled. Nothing was saved or shared.');
    expect(sharing.available).not.toHaveBeenCalled();
    expect(sharing.share).not.toHaveBeenCalled();
    expect(fsProbe.files).toEqual([]);
  });

  it('passes cancellation into the system handoff and removes the file before opening the sheet', async () => {
    const controller = new AbortController();
    fetched.mockResolvedValue(new Response('a,b\n', { status: 200 }));
    sharing.available.mockImplementationOnce(async () => {
      controller.abort();
      return true;
    });
    const failure = await exportReport(
      'https://fleet.test',
      runBody('r1', '2026-01-01', '2026-01-01'),
      'csv',
      { signal: controller.signal },
    ).catch((reason) => reason);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).cancelled).toBe(true);
    expect(exportFailure(failure)).toBe('Export cancelled. Nothing was saved or shared.');
    expect(sharing.share).not.toHaveBeenCalled();
    expect(fsProbe.files.every((one) => !one.exists)).toBe(true);
  });

  it('falls back to the requested extension when the attachment name has another suffix', async () => {
    vi.useFakeTimers();
    fetched.mockResolvedValue(
      new Response('a,b\n', {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="report.txt"' },
      }),
    );
    await exportReport('https://fleet.test', runBody('r1', '2026-01-01', '2026-01-01'), 'csv');
    const [uri, options] = sharing.share.mock.calls[0] ?? [];
    expect(uri).toMatch(/\.csv$/);
    expect(options).toEqual({ mimeType: 'text/csv', dialogTitle: 'report.txt' });
  });
});
