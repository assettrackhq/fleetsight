// What an answer grouped twice becomes, and what a form that needs a second level does without one.

import { describe, expect, it } from 'vitest';
import type { ReportResult } from '@/api';
import { BANDS_MOST, bandTone, pivoted, REST } from './pivot';

const result = (
  columns: { key: string; label: string; align?: 'right' }[],
  rows: Record<string, unknown>[],
): ReportResult => ({ columns, rows }) as unknown as ReportResult;

const matrix = (bands: number) =>
  result(
    [
      { key: 'unit', label: 'Unit' },
      { key: 'kind', label: 'Kind' },
      { key: 'total', label: 'Total', align: 'right' },
    ],
    Array.from({ length: bands }, (_, i) => [
      { unit: 'Van 1', kind: `k${i}`, total: bands - i },
      { unit: 'Van 2', kind: `k${i}`, total: 1 },
    ]).flat(),
  );

describe('pivoted', () => {
  it('is null when the answer is grouped once, so the form can fall back', () => {
    const once = result(
      [
        { key: 'unit', label: 'Unit' },
        { key: 'total', label: 'Total', align: 'right' },
      ],
      [{ unit: 'Van 1', total: 3 }],
    );
    expect(pivoted(once)).toBeNull();
  });

  it('is null when the answer has no rows, so the form falls back to its empty state', () => {
    const empty = result(
      [
        { key: 'unit', label: 'Unit' },
        { key: 'kind', label: 'Kind' },
        { key: 'total', label: 'Total', align: 'right' },
      ],
      [],
    );
    expect(pivoted(empty)).toBeNull();
  });

  it('folds raw bands that read the same into one bucket', () => {
    const same = result(
      [
        { key: 'unit', label: 'Unit' },
        { key: 'kind', label: 'Kind' },
        { key: 'total', label: 'Total', align: 'right' },
      ],
      [
        { unit: 'Van 1', kind: 'k_0', total: 2 },
        { unit: 'Van 1', kind: 'K 0', total: 3 },
      ],
    );
    expect(pivoted(same)?.bands).toEqual(['K 0']);
    expect(pivoted(same)?.cells).toEqual([[5]]);
  });

  it('keeps a band whose grouping value is missing', () => {
    const missing = result(
      [
        { key: 'unit', label: 'Unit' },
        { key: 'kind', label: 'Kind' },
        { key: 'total', label: 'Total', align: 'right' },
      ],
      [{ unit: 'Van 1', total: 4 }],
    );
    expect(pivoted(missing)?.bands).toEqual(['—']);
    expect(pivoted(missing)?.cells).toEqual([[4]]);
  });

  it('keeps the first grouping in the order it arrived and ranks the bands by total', () => {
    const pivot = pivoted(matrix(3));
    expect(pivot?.labels).toEqual(['Van 1', 'Van 2']);
    expect(pivot?.bands).toEqual(['K0', 'K1', 'K2']);
    expect(pivot?.cells).toEqual([
      [3, 2, 1],
      [1, 1, 1],
    ]);
    expect(pivot?.totals).toEqual([6, 3]);
  });

  it('folds the bands past the fifth into one remainder', () => {
    const pivot = pivoted(matrix(BANDS_MOST + 2));
    expect(pivot?.bands).toHaveLength(BANDS_MOST + 1);
    expect(pivot?.bands.at(-1)).toBe(REST);
    /// The remainder holds what the kept bands left: the row still adds up to its total.
    expect(pivot?.cells[0]?.at(-1)).toBe(2 + 1);
    expect(pivot?.totals[0]).toBe(7 + 6 + 5 + 4 + 3 + 2 + 1);
  });

  it('leaves the remainder neutral rather than giving it a sixth hue', () => {
    expect(bandTone(REST, 0)).toBe('var(--subtle)');
    expect(bandTone('k0', 0)).not.toBe('var(--subtle)');
  });
});
