export const sum = (field: string, label: string, as = field) => ({
  field,
  agg: 'sum',
  as,
  label,
  align: 'right' as const,
});
export const count = (field: string, label: string, as: string) => ({
  field,
  agg: 'count',
  as,
  label,
  align: 'right' as const,
});
export const max = (field: string, label: string, as = field) => ({
  field,
  agg: 'max',
  as,
  label,
  align: 'right' as const,
});

export const perDay = [{ field: 'day', granularity: 'day' }];
export const byDay = [{ by: 'day' }];

/// The `trips` source holds trips and idle spans both. A driving measure counts the trips alone.
/// Idling is every idle span, at a kerb as well as inside a trip; a trip's own `idleMin` holds only
/// the second.
const TRIP = [{ field: 'kind', op: '=' as const, value: 'trip' }];
const IDLE = [{ field: 'kind', op: '=' as const, value: 'idle' }];
export const onTrips = <M extends object>(metric: M) => ({ ...metric, where: TRIP });
export const idling = (label: string) => ({
  ...sum('durationMin', label, 'idleMin'),
  where: IDLE,
});

export const distinct = (field: string, label: string, as: string) => ({
  field,
  agg: 'countDistinct',
  as,
  label,
  align: 'right' as const,
});

/// A figure with the trend under it: one row a day for the line, and the totals line for the
/// figure, so the number on the tile is the whole window and not its last day.
export const daily = (
  source: string,
  metric: object,
  filter?: { field: string; op: string; value: string }[],
) => ({
  source,
  ...(filter ? { filter } : {}),
  groupBy: perDay,
  metrics: [metric],
  sort: byDay,
  totals: true,
});
