// An answer grouped twice read as a matrix: the first grouping down one side, the second across.
// A spec may group on two levels already, so no form here asks the server for anything new.

import { roundConverted } from '@routly/contract/plain';
import type { ReportResult } from '@/api';
import { eventName } from '@/domain/meta';
import { bucket } from '@/format';
import { m } from '@/paraglide/messages.js';
import { columnConverted } from './cells';
import { chartValue, measureKey } from './rows';
import { TONES } from './tones';

/** Series before the remainder: a stack of twenty bands is a colour chart, not an answer. */
export const BANDS_MOST = TONES.length;
/** What the bands past the fifth are called once they are added together. */
export const REST = m.kit_term_everything_else();

export type Pivot = {
  /** The first grouping's values, in the order the compiler handed them over. */
  labels: string[];
  /** The second grouping's values, the largest first, the rest folded into one band; days in order. */
  bands: string[];
  /** `cells[label][band]`, the measure summed for that pair. */
  cells: number[][];
  totals: number[];
  measure: string;
};

/// The same names the slices of `sliced` carry, so a band reads alike in every form.
const named = (key: string, value: string) => (key === 'day' ? bucket(value) : eventName(value));

/**
 * The matrix an answer grouped twice makes, or null when it is grouped once or has no rows: a
 * form that needs a second level says so by falling back, rather than drawing an empty chart.
 */
export function pivoted(result: ReportResult, field?: string): Pivot | null {
  const measure = measureKey(result, field);
  const dims = result.columns.filter((one) => one.key !== measure).map((one) => one.key);
  const [down, across] = dims;
  if (!measure || !down || !across || result.rows.length === 0) return null;

  const converted = columnConverted(result.columns.find((one) => one.key === measure));
  const labels: string[] = [];
  const sums = new Map<string, number>();
  const per = new Map<string, Map<string, number>>();
  for (const row of result.rows) {
    const side = named(down, String(row[down] ?? '—'));
    const band =
      across === 'day' ? String(row[across] ?? '—') : named(across, String(row[across] ?? '—'));
    const value = chartValue(row[measure]);
    if (!per.has(side)) {
      per.set(side, new Map());
      labels.push(side);
    }
    const line = per.get(side);
    line?.set(band, (line.get(band) ?? 0) + value);
    sums.set(band, (sums.get(band) ?? 0) + value);
  }

  /// Days across are a time axis: every one of them, in date order, none folded away.
  const ranked =
    across === 'day'
      ? [...sums.keys()].sort()
      : [...sums.entries()].sort((a, b) => b[1] - a[1]).map(([band]) => band);
  const kept = across === 'day' ? ranked : ranked.slice(0, BANDS_MOST);
  const shown = across === 'day' ? kept.map((one) => named(across, one)) : kept;
  const bands = ranked.length > kept.length ? [...shown, REST] : shown;
  const cells = labels.map((side) => {
    const line = per.get(side) ?? new Map<string, number>();
    const row = kept.map((band) => roundConverted(line.get(band) ?? 0, converted));
    if (bands.length === kept.length) return row;
    const rest = [...line.entries()]
      .filter(([band]) => !kept.includes(band))
      .reduce((all, [, value]) => all + value, 0);
    return [...row, roundConverted(rest, converted)];
  });

  return {
    labels,
    bands,
    cells,
    totals: cells.map((row) =>
      roundConverted(
        row.reduce((a, b) => a + b, 0),
        converted,
      ),
    ),
    measure,
  };
}

/** A band's hue, with the remainder left neutral: "Other" is not a sixth kind of thing. */
export const bandTone = (band: string, at: number) =>
  band === REST ? 'var(--subtle)' : (TONES[at] ?? 'var(--subtle)');
