// The stretch of time every line and bars card on a unit's page draws one point for: a day, a week
// or a month (`by=day|week|month`), a day unless the address says otherwise.

import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';

export const TIMES = ['day', 'week', 'month'] as const;
export type Time = (typeof TIMES)[number];

export const TIME_LABEL: Record<Time, string> = {
  day: m.labels_select_daily(),
  week: m.labels_select_weekly(),
  month: m.labels_select_monthly(),
};

export const timeOf = (params: URLSearchParams): Time =>
  TIMES.find((t) => t === params.get('by')) ?? 'day';

/** The page's grouping and changing it; a day is the default, so it leaves the address. */
export function useGrouping() {
  const [params, setParams] = useKeptSearchParams();
  const setBy = (next: Time) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        if (next === 'day') out.delete('by');
        else out.set('by', next);
        return out;
      },
      { replace: true },
    );
  return { by: timeOf(params), setBy };
}
