// An answer turned into the rows a chart draws. Two ways to read a cell live here together,
// because they differ on purpose and a second copy of either one drifts from this one.

import type { ReportResult } from '@/api';
import { eventName } from '@/domain/meta';
import { bucket } from '@/format';

/** A bar chart truncates long names, so only this many lie down before the rest is cut. */
export const BARS_MOST = 16;
/** Slices before the remainder: a pie of twenty is a colour chart, not an answer. */
export const SLICES_MOST = 4;

/** The column a chart is about: the one the view names, or the first one the compiler right-aligned. */
export function measureKey(result: ReportResult, field?: string): string | undefined {
  if (field && result.columns.some((one) => one.key === field)) return field;
  return (result.columns.find((one) => one.align === 'right') ?? result.columns[1])?.key;
}

/** The column a chart is grouped by: the first one that is not the measure. */
export const labelKey = (result: ReportResult, measure?: string): string | undefined =>
  result.columns.find((one) => one.key !== measure)?.key;

/** What a cell is worth on an axis: a formatted figure keeps its digits, anything else is nothing. */
export const chartValue = (cell: string | number | undefined): number => {
  if (typeof cell === 'number') return cell;
  const parsed = Number.parseFloat(String(cell ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * A cell as a plain number, NaN when it is not one. A comparison reads cells this way instead of
 * `chartValue`: "1 h 20 m" stripped of its letters is 120, and a change against 120 means nothing.
 */
export const plainNumber = (cell: string | number | undefined): number =>
  typeof cell === 'number' ? cell : Number.parseFloat(String(cell ?? ''));

export type Slice = { label: string; value: number; shown: string; before?: number };

/**
 * The rows a chart draws, in the order the compiler handed them over, each with the earlier
 * answer's row at the same place when there is one to compare with.
 */
export function sliced(result: ReportResult, field?: string, before?: ReportResult): Slice[] {
  const measure = measureKey(result, field);
  const label = labelKey(result, measure);
  if (!measure) return [];
  return result.rows.map((row, at) => {
    const earlier = before?.rows[at]?.[measure];
    return {
      label:
        label === 'day'
          ? bucket(String(row[label] ?? '—'))
          : eventName(String(row[label ?? ''] ?? '—')),
      value: chartValue(row[measure]),
      shown: String(row[measure] ?? '0'),
      ...(earlier === undefined ? {} : { before: chartValue(earlier) }),
    };
  });
}

export const median = (list: number[]) => {
  const sorted = [...list].sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
    : (sorted[mid] ?? 0);
};
