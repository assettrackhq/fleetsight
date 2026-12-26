/// Direct drivers and current groups are alternatives. The historical group's label is never stored:
/// current live membership is read separately for every temporal run.
export function driverScopeIds(
  drivers: Iterable<string>,
  groups: Iterable<string>,
): Map<string, Set<string>> {
  const selected = new Map<string, Set<string>>();
  for (const id of drivers) selected.set(`driver:${id}`, new Set());
  for (const id of groups) selected.set(`group:${id}`, new Set());
  return selected;
}

export function matchesDriverScope(
  attributed: { driverId?: string; driverGroupIds: string[] },
  selected: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  return Boolean(
    attributed.driverId &&
      (selected.has(`driver:${attributed.driverId}`) ||
        attributed.driverGroupIds.some((id) => selected.has(`group:${id}`))),
  );
}

import type { Raw } from '../../reports/engine/index.js';
import type { temporalDrivers } from './scopes.js';

type Span = { id: string; name: string; from: number; to: number; groupIds: string[] };
export type DriverEvidence = typeof temporalDrivers;

function period(row: Raw, source: string): readonly [number, number] {
  if (source === 'trips' || source === 'stops' || source === 'zoneVisits') {
    /// Public occurrence stamps stay whole; these internal bounds name the measures' clipped period.
    const clipped = [Number(row.begin), Number(row.end)] as const;
    if (clipped.every(Number.isFinite)) return clipped;
    if (source === 'zoneVisits') return [Number(row.entered), Number(row.left)];
    return [Number(row.began), Number(row.ended)];
  }
  if (source === 'units') {
    const at = Number(row.lastSeen);
    return [at, at];
  }
  if (source === 'health') return [Number(row.begin), Number(row.end)];
  const at = Number(row.at);
  return [at, at];
}

/** Batch temporal attribution by unit; membership is decorated after `temporalDrivers` reads it. */
export async function annotateFleetDrivers(
  rows: Raw[],
  source: string,
  evidence: DriverEvidence,
  selected?: ReadonlyMap<string, ReadonlySet<string>>,
): Promise<Raw[]> {
  if (selected?.size === 0) return [];
  const byUnit = new Map<string, Raw[]>();
  for (const row of rows) {
    const id = String(row.unitId);
    byUnit.set(id, [...(byUnit.get(id) ?? []), row]);
  }
  const loaded = await Promise.all(
    [...byUnit].map(async ([unitId, scope]) => {
      const periods = scope.map((row) => period(row, source));
      const bounds = periods.filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to));
      let spans: Awaited<ReturnType<DriverEvidence>> = [];
      if (bounds.length > 0) {
        const first = Math.min(...bounds.map(([start]) => start));
        const last = Math.max(...bounds.map(([, end]) => end));
        const finalPoint = bounds.some(([start, end]) => start === end && end === last);
        /// The evidence end is exclusive; one millisecond covers a final point without widening
        /// the row's own period, so assignment ends and handovers keep their original meaning.
        spans = await evidence(unitId, first, finalPoint ? last + 1 : last);
      }
      return scope.map((row, index) => decorate(row, periods[index]!, spans));
    }),
  );
  return loaded.flat();
}

function decorate(
  row: Raw,
  period: readonly [number, number],
  evidence: Awaited<ReturnType<typeof temporalDrivers>>,
): Raw {
  const [start, end] = period;
  const point = start === end;
  const spans: Span[] =
    Number.isFinite(start) && Number.isFinite(end)
      ? evidence
          .filter((slot) =>
            point
              ? slot.from <= start &&
                (start < slot.to || (slot.from === start && slot.to === start))
              : slot.from < end && slot.to > start,
          )
          .map((slot) => ({
            id: slot.driverId,
            name: slot.driverName,
            from: Math.max(start, slot.from),
            to: Math.min(end, slot.to),
            groupIds: slot.groupIds,
          }))
      : [];
  return {
    ...row,
    begin: start,
    end,
    driverSpans: spans,
    driverId: undefined,
    driverName: undefined,
    driverGroupId: [],
    driverGroup: [],
    driverGroupNames: Object.fromEntries(evidence.flatMap((one) => Object.entries(one.groupNames))),
  };
}
