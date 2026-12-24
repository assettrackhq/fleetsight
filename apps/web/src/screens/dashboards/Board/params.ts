// A dashboard's parameters live in the address while it is open, as a unit page's span does, so a
// link opens what was being looked at. A link that names none starts from the ones it was saved with.

import { SCREEN_RANGES } from '@routly/contract/plain';
import { useMemo } from 'react';
import type { ScreenParameters } from '@/api';
import { useCompare } from '@/domain/compare';
import { useGrouping } from '@/domain/grouping';
import { useSpan } from '@/domain/period';
import { day } from '@/format';
import { useKeptSearchParams } from '@/lib/searchParams';

const KEYS = [
  'range',
  'from',
  'to',
  'day',
  'by',
  'compare',
  'compareFrom',
  'compareTo',
  'units',
  'groups',
];

/** The address a dashboard opens on, or null when the address already says something. */
export function seeded(
  params: URLSearchParams,
  saved: ScreenParameters | undefined,
): URLSearchParams | null {
  if (KEYS.some((k) => params.has(k))) return null;
  const out = new URLSearchParams(params);
  // A named span wins over the dates kept beside it: "Last 7 days" opens on the last seven.
  if (saved?.range) out.set('range', saved.range);
  else if (saved?.from && saved.to) {
    out.set('from', saved.from);
    out.set('to', saved.to);
  } else out.set('range', '7d');
  if (saved?.groupBy && saved.groupBy !== 'day') out.set('by', saved.groupBy);
  if (saved?.compare === 'custom') {
    if (saved.compareFrom && saved.compareTo) {
      out.set('compareFrom', saved.compareFrom);
      out.set('compareTo', saved.compareTo);
    }
  } else if (saved?.compare) out.set('compare', saved.compare);
  if (saved?.unitIds?.length) out.set('units', saved.unitIds.join(','));
  if (saved?.groupIds?.length) out.set('groups', saved.groupIds.join(','));
  return out;
}

/** The address with its own parameters replaced by the saved ones, for a dashboard read again. */
export function reseeded(params: URLSearchParams, saved: ScreenParameters | undefined) {
  const bare = new URLSearchParams(params);
  for (const key of KEYS) bare.delete(key);
  return seeded(bare, saved);
}

/**
 * The units and the unit groups the address names; naming neither is every unit. A group means its
 * members as they are now, which the server and `useScopeUnits` work out.
 */
export function useUnitIds() {
  const [params, setParams] = useKeptSearchParams();
  const rawUnits = params.get('units') ?? '';
  const rawGroups = params.get('groups') ?? '';
  const unitIds = useMemo(() => rawUnits.split(',').filter(Boolean), [rawUnits]);
  const groupIds = useMemo(() => rawGroups.split(',').filter(Boolean), [rawGroups]);
  // Both lists in one write: two in a row would each start from the same address and lose one.
  const setPick = (pick: { unitIds: string[]; groupIds: string[] }) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        for (const [key, ids] of [
          ['units', pick.unitIds],
          ['groups', pick.groupIds],
        ] as const) {
          if (ids.length) out.set(key, ids.join(','));
          else out.delete(key);
        }
        return out;
      },
      { replace: true },
    );
  return { unitIds, groupIds, setPick };
}

/** What the address shows, as a dashboard saves it: a picked preset by name, a custom span by dates. */
export function useParameters(): ScreenParameters {
  const { period, key: preset } = useSpan();
  const range = SCREEN_RANGES.find((r) => r === preset);
  const { by } = useGrouping();
  const { key, earlier } = useCompare();
  const { unitIds, groupIds } = useUnitIds();
  return {
    ...(range ? { range } : { from: day(new Date(period.from)), to: day(new Date(period.to)) }),
    ...(unitIds.length ? { unitIds } : {}),
    ...(groupIds.length ? { groupIds } : {}),
    ...(by === 'day' ? {} : { groupBy: by }),
    ...(key
      ? { compare: key }
      : earlier
        ? { compare: 'custom', compareFrom: earlier.from, compareTo: earlier.to }
        : {}),
  };
}
