// Time as the screens ask for it. A unit's screens look at one day, picked off a strip of days;
// a fleet-wide list looks at a named span ("Last 7 days") or a stretch of days on a calendar.

import { dayIn, daySpan, shiftDay } from '@routly/contract/plain';
import { createContext, useContext } from 'react';
import { limits } from '@/app/limits';
import { timeZone, day as ymdOf } from '@/format';
import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';

/** ISO instants; both empty means no limit at all. */
export type Period = { from: string; to: string };

export type PresetKey = 'all' | 'today' | 'yesterday' | '7d' | '30d';

export const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'all', label: m.kit_text_all_time() },
  { key: 'today', label: m.common_badge_today() },
  { key: 'yesterday', label: m.labels_select_yesterday() },
  { key: '7d', label: m.labels_select_last_7_days() },
  { key: '30d', label: m.labels_select_last_30_days() },
];

/** What a fleet-wide list offers. */
export const LIST_PRESETS: PresetKey[] = PRESETS.map((p) => p.key);

/** One day of the reader's, "YYYY-MM-DD", as the span from its first to its last millisecond. */
export function ofDay(ymd: string): Period {
  const { start, end } = daySpan(ymd, timeZone());
  return { from: new Date(start).toISOString(), to: new Date(end - 1).toISOString() };
}

/**
 * `period` as it was picked in `zone`, cut again for the reader's zone now. A preset follows the new
 * zone's today, as its name says; days picked on a calendar stay the same days.
 */
export function recut(key: PresetKey | null, period: Period, zone: string): Period {
  if (key) return resolve(key);
  const named = (iso: string) => ofDay(dayIn(Date.parse(iso), zone));
  return {
    from: period.from && named(period.from).from,
    to: period.to && named(period.to).to,
  };
}

/** The day `n` days after a "YYYY-MM-DD" day. */
export const addDays = shiftDay;

/** The span a preset names today. */
export function resolve(key: PresetKey, now = new Date()): Period {
  const today = ymdOf(now);
  const span = (a: string, b: string) => ({ from: ofDay(a).from, to: ofDay(b).to });
  switch (key) {
    case 'all':
      return { from: '', to: '' };
    case 'today':
      return ofDay(today);
    case 'yesterday':
      return ofDay(addDays(today, -1));
    case '7d':
      return span(addDays(today, -6), today);
    case '30d':
      return span(addDays(today, -29), today);
  }
}

const isPreset = (value: string | null): value is PresetKey => PRESETS.some((p) => p.key === value);

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** The span a list's address names: `range=<preset>`, or `from` and `to`, each a day or an instant. */
export function readPeriod(params: URLSearchParams, fallback: PresetKey) {
  const range = params.get('range');
  if (isPreset(range)) return { key: range as PresetKey | null, period: resolve(range) };
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  if (from || to) {
    return {
      key: null,
      period: {
        from: DAY_ONLY.test(from) ? ofDay(from).from : from,
        to: DAY_ONLY.test(to) ? ofDay(to).to : to,
      },
    };
  }
  return { key: fallback as PresetKey | null, period: resolve(fallback) };
}

/** The address params for a span: a preset by name, any other by its two ends. */
export function periodParams(key: PresetKey | null, period: Period): Record<string, string | null> {
  return key
    ? { range: key, from: null, to: null }
    : { range: null, from: period.from, to: period.to };
}

/** The day a unit's screens show, from `day=` in the address (today when none), and changing it. */
export function useDay() {
  const [params, setParams] = useKeptSearchParams();
  const today = ymdOf(new Date());
  const raw = params.get('day');
  const ymd = raw && DAY_ONLY.test(raw) ? raw : today;
  const setYmd = (next: string) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        if (next === today) out.delete('day');
        else out.set('day', next);
        return out;
      },
      { replace: true },
    );
  return { ymd, period: ofDay(ymd), setYmd };
}

/** The presets a unit's card offers, all inside the span the server reads one unit over. */
export const UNIT_PRESETS: PresetKey[] = ['today', 'yesterday', '7d', '30d'];

/**
 * The longest span a page's chips may pick, in days, or null for no limit. A unit's page reads one
 * unit's trips and sensors, which the server serves `unitSpanDays` at a time, and that is what the
 * unset default stands for; a dashboard asks the report engine, which has no such limit, and
 * provides null.
 */
export const SpanLimit = createContext<number | null | undefined>(undefined);
export function useSpanLimit(): number | null {
  const most = useContext(SpanLimit);
  return most === undefined ? limits().unitSpanDays : most;
}

const valid = (iso: string) => iso !== '' && !Number.isNaN(Date.parse(iso));

/**
 * The span a unit's card shows from its address: a unit preset by name, or `from` and `to`, at most
 * `most` days ending on `to`. An old `day=` link reads as that day. Anything else reads as today, so a
 * hand-edited link never reaches the server as a span it would refuse.
 */
export function unitSpanOf(
  params: URLSearchParams,
  now: Date,
  most: number | null,
): { key: PresetKey | null; period: Period } {
  const today = { key: 'today' as PresetKey | null, period: resolve('today', now) };
  const legacy = params.get('day');
  if (legacy && DAY_ONLY.test(legacy)) return { key: null, period: ofDay(legacy) };
  const range = params.get('range');
  if (range) {
    const key = UNIT_PRESETS.find((p) => p === range);
    return key ? { key, period: resolve(key, now) } : today;
  }
  const { period } = readPeriod(params, 'today');
  if (!params.get('from') || !valid(period.from) || !valid(period.to)) return today;
  const from = new Date(period.from).toISOString();
  const to = new Date(period.to).toISOString();
  if (from > to) return today;
  if (most === null) return { key: null, period: { from, to } };
  const earliest = ofDay(addDays(ymdOf(new Date(to)), -(most - 1))).from;
  // biome-ignore lint/complexity/useMathMinMax: ISO strings, which Math.max would turn into NaN
  return { key: null, period: { from: from < earliest ? earliest : from, to } };
}

/** The span a unit's card shows and changing it. `ymd` is its last day, for parts that show one. */
export function useSpan() {
  const [params, setParams] = useKeptSearchParams();
  const { key, period } = unitSpanOf(params, new Date(), useSpanLimit());
  const ymd = ymdOf(new Date(period.to));
  const setPeriod = (nextKey: PresetKey | null, next: Period) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        out.delete('day');
        for (const [k, v] of Object.entries(
          nextKey === 'today' ? { range: null, from: null, to: null } : periodParams(nextKey, next),
        )) {
          if (v === null) out.delete(k);
          else out.set(k, v);
        }
        return out;
      },
      { replace: true },
    );
  const setYmd = (next: string) => setPeriod(null, ofDay(next));
  return { ymd, period, setYmd, key, setPeriod };
}

/** A unit screen's day as its parts hand it down. */
export type When = ReturnType<typeof useDay> & {
  /** The page shows the day strip above its modules, so a module does not show its own. */
  above?: boolean;
  /** How many days a module's strip shows: more on a page than in a pane. */
  strip?: number;
};
