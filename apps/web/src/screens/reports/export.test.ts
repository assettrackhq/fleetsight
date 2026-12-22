import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReportResult } from '@/api';
import { setMeasurement } from '@/format';

const saved = vi.hoisted(() => vi.fn());
vi.mock('@/lib/csv', async (load) => ({ ...(await load<object>()), save: saved }));

import { fileCell, format, heading } from './cells';
import { csv, markdown } from './export';

const result: ReportResult = {
  columns: [
    { key: 'unit', label: 'Unit' },
    { key: 'distanceKm', label: 'Distance', align: 'right', shape: 'km' },
    { key: 'maxSpeedKmh', label: 'Top speed', align: 'right', shape: 'kmh' },
  ],
  rows: [{ unit: 'Van 1', distanceKm: 160.9344, maxSpeedKmh: 100 }],
  totals: { unit: 'Total', distanceKm: 160.9344 },
  ranAt: '2026-01-01T00:00:00.000Z',
};

afterEach(() => {
  setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' });
  saved.mockReset();
});

describe('a report file in the person’s units', () => {
  it('names the shown unit in the header and converts the cells, totals included', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    expect(heading(result.columns[1]!, false)).toBe('Distance (mi)');
    expect(heading(result.columns[2]!, false)).toBe('Top speed (mph)');
    expect(format(160.9344, 'km')).toBe('100.0');
    expect(format(100, 'kmh')).toBe('62');
    csv(result, 'trips');
    const [body] = saved.mock.calls[0] as [string];
    const lines = body.split('\n');
    expect(lines[0]).toBe('"Unit","Distance (mi)","Top speed (mph)"');
    const row = lines[1]!.split(',');
    expect(row[0]).toBe('"Van 1"');
    expect(Number(row[1]!.replaceAll('"', ''))).toBeCloseTo(100, 10);
    expect(Number(row[2]!.replaceAll('"', ''))).toBe(62.14);
    const total = lines[2]!.split(',');
    expect(Number(total[1]!.replaceAll('"', ''))).toBeCloseTo(100, 10);
  });

  it('does the same in a Markdown file', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    markdown(result, 'trips');
    const [body] = saved.mock.calls[0] as [string];
    const lines = body.split('\n');
    expect(lines[2]).toBe('| Unit | Distance (mi) | Top speed (mph) |');
    const cells = lines[4]!.split('|');
    expect(Number(cells[2]!.trim())).toBeCloseTo(100, 10);
    expect(Number(cells[3]!.trim())).toBe(62.14);
  });

  it('leaves metric file cells unchanged', () => {
    expect(fileCell(result.columns[1]!, 37.1)).toBe(37.1);
    expect(fileCell(result.columns[2]!, 67.123)).toBe(67.123);
    csv(result, 'trips');
    const [body] = saved.mock.calls[0] as [string];
    const row = body.split('\n')[1]!.split(',');
    expect(row[1]).toBe('"160.9344"');
    expect(row[2]).toBe('"100"');
  });
});
