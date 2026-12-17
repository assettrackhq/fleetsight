// What the charts that draw their own svg share: the point under the pointer, a value scale and a
// path through the values. Recharts draws the report views; these are for the timelines beside them.
import { DAY_MS, SECOND_MS } from '@/domain/time';

/** How much of the range is left free above and below a line read against its own values. */
const HEADROOM = 0.08;

/** Index of the point nearest to t, by bisection: a week of points is a thousand of them. */
export function nearest(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  if (hi < 0) return -1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] ?? 0) < t) lo = mid;
    else hi = mid;
  }
  return Math.abs((times[lo] ?? 0) - t) <= Math.abs((times[hi] ?? 0) - t) ? lo : hi;
}

/**
 * A y for values read against their own range, and the range itself, which the legend prints. An
 * on/off sensor is 0 to 1 whatever it happens to do in this window, or a day without a start reads
 * as if the ignition were never off.
 */
export function ownRange(values: (number | null)[], height: number, step = false) {
  const known = values.filter((v) => v !== null);
  const lo = step || known.length === 0 ? 0 : Math.min(...known);
  const hi = step ? 1 : known.length === 0 ? 0 : Math.max(...known);
  const pad = hi === lo ? 1 : (hi - lo) * HEADROOM;
  return {
    lo,
    hi,
    y: (v: number) => height - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * height,
  };
}

/**
 * A path through the values; an on/off sensor steps, it is never half on between two messages. A
 * missing value breaks the line: the next one starts a new piece, so a gap never reads as a slope.
 * Drawn with a round cap, so a piece of one value is seen.
 */
export function linePath(
  values: (number | null)[],
  x: (i: number) => number,
  y: (v: number) => number,
  step = false,
) {
  return values
    .flatMap((v, i) => {
      if (v === null) return [];
      const px = x(i).toFixed(1);
      const start = i === 0 || values[i - 1] === null;
      if (step && !start) return [`H${px} V${y(v).toFixed(1)}`];
      const at = `${start ? 'M' : 'L'}${px} ${y(v).toFixed(1)}`;
      // A value alone between gaps: a bare move draws nothing, a hair of a line shows as a dot.
      const alone = start && (values[i + 1] ?? null) === null;
      return [alone ? `${at} h0.1` : at];
    })
    .join(' ');
}

/** Where a switch is on, as [first, past-last) index pairs: one rect a run, or seams show between.
 * A missing value is not on. */
export function onRuns(values: (number | null)[]): [number, number][] {
  const runs: [number, number][] = [];
  values.forEach((v, k) => {
    if (!v) return;
    const last = runs.at(-1);
    if (last && last[1] === k) last[1] = k + 1;
    else runs.push([k, k + 1]);
  });
  return runs;
}

const STEPS_MS = [
  1, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200,
].map((s) => s * SECOND_MS);

/**
 * Times on a round local clock step inside the span, at most `count` of them, for the time axis.
 * Never on an edge, where a centred label would hang outside the plot.
 */
export function timeTicks(from: number, to: number, count = 5): { at: number; step: number }[] {
  if (!(to > from) || !(count > 0)) return [];
  const span = to - from;
  const step = STEPS_MS.find((s) => span / s <= count) ?? Math.ceil(span / count / DAY_MS) * DAY_MS;
  // Local fields read as a UTC timeline, so stepping it moves the local clock by `step` and a day
  // stays a calendar day across a DST change rather than a fixed count of hours.
  const wall = (d: Date) =>
    Date.UTC(
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      d.getHours(),
      d.getMinutes(),
      d.getSeconds(),
      d.getMilliseconds(),
    );
  const local = (at: number) => {
    const w = new Date(at);
    return new Date(
      w.getUTCFullYear(),
      w.getUTCMonth(),
      w.getUTCDate(),
      w.getUTCHours(),
      w.getUTCMinutes(),
      w.getUTCSeconds(),
      w.getUTCMilliseconds(),
    ).getTime();
  };
  const out: { at: number; step: number }[] = [];
  const end = wall(new Date(to));
  let next = (Math.floor(wall(new Date(from)) / step) + 1) * step;
  for (; next <= end; next += step) {
    const at = local(next);
    if (at > from && at < to && at !== out.at(-1)?.at) out.push({ at, step });
  }
  return out;
}
