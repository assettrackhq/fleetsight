// The units of a card's scope, whole: the one unit a unit's page hands over, or the fleet's units
// a dashboard names, directly or by group, every unit when it names none.

import { useMemo } from 'react';
import { type Unit, type Units, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { scopeIds, useUnitGroups } from '@/domain/unitGroups';
import type { Scope } from './model';

/** The scope's units in fleet order; null while the fleet, or the groups it names, load. */
export function useScopeUnits(scope: Scope): Unit[] | null {
  const { data } = useLoad<Units>(scope.unit ? null : '/vehicles', POLL_MS.steady, 'units');
  const grouped = !scope.unit && (scope.groupIds?.length ?? 0) > 0;
  const { groups } = useUnitGroups(grouped);
  const ids = [scope.unitIds.join(','), scope.groupIds?.join(',')].join('|');
  // biome-ignore lint/correctness/useExhaustiveDependencies: ids stands for the lists
  return useMemo(() => {
    if (scope.unit) return [scope.unit];
    if (!data || (grouped && !groups)) return null;
    const wanted = scopeIds(scope.unitIds, scope.groupIds, groups ?? []);
    return wanted ? data.vehicles.filter((u) => wanted.includes(u.id)) : data.vehicles;
  }, [scope.unit, data, groups, ids]);
}
