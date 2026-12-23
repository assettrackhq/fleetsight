import { describe, expect, it, vi } from 'vitest';
import type { RanWidget, ReportResult } from '@/api';
import { readable } from '@/charts/cells';
import { stampMs } from '@/domain/time';
import { at } from '@/format';
import { format, heading } from './cells';
import { csv } from './export';

const saved = vi.hoisted(() => vi.fn());
vi.mock('@/lib/csv', async (load) => ({ ...(await load<object>()), save: saved }));

const began: ReportResult['columns'][number] = { key: 'began', label: 'Began', shape: 'stamp' };
const result = {
  columns: [began],
  rows: [{ began: '2026-03-01 23:30' }],
  totals: null,
  credits: [],
} as unknown as ReportResult;

// A worker thread cannot change its zone, so what is expected follows the host's.
const instant = new Date('2026-03-01T23:30:00Z');
const two = (n: number) => String(n).padStart(2, '0');
const local = `${instant.getFullYear()}-${two(instant.getMonth() + 1)}-${two(instant.getDate())} ${two(instant.getHours())}:${two(instant.getMinutes())}`;
const shown = at(instant.toISOString());
const zoned = `Began (${Intl.DateTimeFormat().resolvedOptions().timeZone})`;

describe('instants in a report', () => {
  it('reads a stamp as UTC and leaves buckets alone', () => {
    expect(stampMs('2026-03-01 23:30')).toBe(Date.parse('2026-03-01T23:30:00Z'));
    for (const bucket of ['2026-03-01', '2026-03-01 09', '2026-W10', 'Mon', ''])
      expect(stampMs(bucket)).toBeNull();
  });

  it('draws it on the reader clock in a table and a figure', () => {
    expect(format('2026-03-01 23:30', 'stamp')).toBe(shown);
    expect(format('2026-03-01 23:30', 'text')).toBe('2026-03-01 23:30');
    const ran = { view: { kind: 'number' }, answer: result } as unknown as RanWidget;
    expect(readable(ran).answer?.rows[0]?.began).toBe(shown);
    const table = { view: { kind: 'table' }, answer: result } as unknown as RanWidget;
    expect(readable(table).answer?.rows[0]?.began).toBe('2026-03-01 23:30');
  });

  it('writes a file on the reader clock and names the zone', async () => {
    expect(heading(began, true)).toBe(zoned);
    csv(result, 'trips');
    const [body] = saved.mock.calls[0] as [string];
    expect(body).toContain(zoned);
    expect(body).toContain(local);
  });
});
