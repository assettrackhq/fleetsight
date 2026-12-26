// The unit list's groups: which units a chosen group leaves in the list and the map, and how the
// units split into folding sections. A unit may be in several groups and appears under each; one
// in none comes last.

import type { Unit, UnitGroup } from '@/api';
import { onOff, usePersisted } from '@/lib/persist';

/** Whether the list is split into a section per group, kept in this browser: on unless turned off. */
export const useGroupedList = () => usePersisted('fs.list.grouped', '1', onOff);

/**
 * The units a group narrows to. A group that is gone, or an old state filter's value, narrows
 * nothing: the list and the map show every unit.
 */
export function unitsInGroup(
  units: Unit[],
  groups: UnitGroup[] | null | undefined,
  group: string | null,
): Unit[] {
  const chosen = groups?.find((one) => one.id === group);
  if (!chosen) return units;
  const ids = new Set(chosen.unitIds);
  return units.filter((unit) => ids.has(unit.id));
}

export type UnitSection = {
  /** Stable key of the section: the group's id, or empty for the units in none. */
  key: string;
  /** The group, or null for the units in no group. */
  group: UnitGroup | null;
  units: Unit[];
};

/** The units split into sections, one per group that holds any of them, the ungrouped ones last. */
export function groupSections(units: Unit[], groups: UnitGroup[]): UnitSection[] {
  const sections: UnitSection[] = [];
  for (const group of groups) {
    const members = units.filter((unit) => group.unitIds.includes(unit.id));
    if (members.length) sections.push({ key: group.id, group, units: members });
  }
  const held = new Set(groups.flatMap((group) => group.unitIds));
  const ungrouped = units.filter((unit) => !held.has(unit.id));
  if (ungrouped.length) sections.push({ key: '', group: null, units: ungrouped });
  return sections;
}
