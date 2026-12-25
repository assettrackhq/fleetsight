// Unit groups: named sets of units kept on the server, a unit in as many as it likes. A scope names
// groups by id and means their members as they are now, so a saved scope follows its groups.

import {
  api,
  type NewUnitGroup,
  type UnitGroup,
  type UnitGroupPatch,
  type UnitGroups,
  useLoad,
} from '@/api';

/** The install's groups by name, null while they load, and the writes that reload them. */
export function useUnitGroups(enabled = true) {
  const { data, error, reload } = useLoad<UnitGroups>(enabled ? '/unit-groups' : null);
  const then = async <T>(write: Promise<T>) => {
    const done = await write;
    reload();
    return done;
  };
  return {
    groups: data?.groups ?? null,
    error,
    reload,
    create: (body: NewUnitGroup) => then(api.post<UnitGroup>('/unit-groups', body)),
    /** A rename, a new member list in place of the old one, or both. */
    update: (id: string, patch: UnitGroupPatch) =>
      then(api.patch<UnitGroup>(`/unit-groups/${id}`, patch)),
    /** One unit in or out; the group's other members are not sent, so nobody's change is undone. */
    put: (id: string, unitId: string, on: boolean) => {
      const path = `/unit-groups/${id}/units/${unitId}`;
      return then(on ? api.put<UnitGroup>(path, {}) : api.del<UnitGroup>(path));
    },
    remove: (id: string) => then(api.del<{ ok: true }>(`/unit-groups/${id}`)),
  };
}

/**
 * The units a scope means, as the server reads it: `unitIds` with the members of `groupIds`. Null is
 * every unit; a group that is gone narrows nothing; a group that is there and empty is no units.
 */
export function scopeIds(
  unitIds: string[],
  groupIds: string[] | undefined,
  groups: Pick<UnitGroup, 'id' | 'unitIds'>[],
): string[] | null {
  const known = groups.filter((one) => groupIds?.includes(one.id));
  if (unitIds.length === 0 && known.length === 0) return null;
  return [...new Set([...unitIds, ...known.flatMap((one) => one.unitIds)])];
}

/** The groups a unit is in, by name. */
export const groupsOf = (unitId: string, groups: UnitGroup[]): UnitGroup[] =>
  groups.filter((one) => one.unitIds.includes(unitId));
