// The period a unit's page sets beside its own: off, a named one (`compare=previous|week|month`),
// or two days of its own (`compareFrom`, `compareTo`). Every chart card reads the same one.

import { DAY_MS, instantOf, wallAt } from '@routly/contract/plain';
import { timeZone, day as ymdOf } from '@/format';
import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';
import { addDays, ofDay, type Period, useSpan, useSpanLimit } from './period';

export const COMPARES = ['previous', 'week', 'month'] as const;
export type CompareKey = (typeof COMPARES)[number];

export const COMPARE_LABEL: Record<CompareKey, string> = {
  previous: m.labels_select_compare_previous(),
  week: m.labels_select_compare_week(),
  month: m.labels_select_compare_month(),
};

/** A wall clock moved back by days and calendar months. */
function wallBack(wall: number, days: number, months: number): number {
  const t = new Date(wall);
  const day = t.getUTCDate();
  t.setUTCDate(1);
  t.setUTCMonth(t.getUTCMonth() - months);
  // 31 March a month back is the last of February, not 3 March.
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last) - days);
  return t.getTime();
}

/**
 * `period` moved back on the reader's clock. Whole days are cut again where they land, since a day
 * the clocks change in need not begin at midnight or last 24 hours; any other span keeps its times.
 * None when a start the clocks skip lands past the end.
 */
function back(period: Period, days: number, months: number): Period | null {
  if (wholeDays(period) !== null) {
    const day = (iso: string) => {
      const ymd = ymdOf(new Date(iso));
      return new Date(wallBack(Date.parse(ymd), days, months)).toISOString().slice(0, 10);
    };
    return { from: ofDay(day(period.from)).from, to: ofDay(day(period.to)).to };
  }
  const moment = (iso: string) =>
    instantOf(wallBack(wallAt(Date.parse(iso), timeZone()), days, months), timeZone());
  const from = moment(period.from);
  const to = moment(period.to);
  if (to <= from) return null;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

/** Whole days a day-bounded period covers, or null when its ends are not whole days. */
function wholeDays(period: Period): number | null {
  const first = ymdOf(new Date(period.from));
  const last = ymdOf(new Date(period.to));
  if (period.from !== ofDay(first).from || period.to !== ofDay(last).to) return null;
  return (Date.parse(last) - Date.parse(first)) / DAY_MS + 1;
}

/**
 * The period `period` is compared with: the one of the same length that ends where it starts, or
 * the same days a week or a calendar month back. None for an open period.
 */
export function earlierOf(period: Period, compare: CompareKey | undefined): Period | null {
  const from = Date.parse(period.from);
  const to = Date.parse(period.to);
  if (!compare || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null;
  if (compare === 'previous') {
    // A whole-day span shifts by its calendar days so a clock change stays at local midnight.
    const days = wholeDays(period);
    if (days !== null) return back(period, days, 0);
    return {
      from: new Date(from - 1 - (to - from)).toISOString(),
      to: new Date(from - 1).toISOString(),
    };
  }
  const [days, months] = compare === 'week' ? [7, 0] : [0, 1];
  return back(period, days, months);
}

const valid = (iso: string | null): iso is string => !!iso && !Number.isNaN(Date.parse(iso));

/**
 * What the address compares `period` with. Two days of its own are held to the unit's longest
 * span, like the page's own, so a hand-edited link never asks the server for more.
 */
export function compareOf(
  params: URLSearchParams,
  period: Period,
  most: number | null,
): { key: CompareKey | null; earlier: Period | null } {
  // `year` was once offered too; a link that still names it gets the period before.
  const named = params.get('compare') === 'year' ? 'previous' : params.get('compare');
  const key = COMPARES.find((k) => k === named) ?? null;
  if (key) return { key, earlier: earlierOf(period, key) };
  const rawFrom = params.get('compareFrom');
  const rawTo = params.get('compareTo');
  if (!valid(rawFrom) || !valid(rawTo)) return { key: null, earlier: null };
  const from = new Date(rawFrom).toISOString();
  const to = new Date(rawTo).toISOString();
  if (from > to) return { key: null, earlier: null };
  if (most === null) return { key: null, earlier: { from, to } };
  const earliest = ofDay(addDays(ymdOf(new Date(to)), -(most - 1))).from;
  // biome-ignore lint/complexity/useMathMinMax: ISO strings, which Math.max would turn into NaN
  return { key: null, earlier: { from: from < earliest ? earliest : from, to } };
}

/** The page's comparison and changing it; `null` turns it off. */
export function useCompare() {
  const [params, setParams] = useKeptSearchParams();
  const { period } = useSpan();
  const { key, earlier } = compareOf(params, period, useSpanLimit());
  const setCompare = (nextKey: CompareKey | null, next: Period | null) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        for (const k of ['compare', 'compareFrom', 'compareTo']) out.delete(k);
        if (nextKey) out.set('compare', nextKey);
        else if (next) {
          out.set('compareFrom', next.from);
          out.set('compareTo', next.to);
        }
        return out;
      },
      { replace: true },
    );
  return { key, earlier, on: key !== null || earlier !== null, setCompare };
}
