// What a pick of units holds and which units the picker lists.

import { m } from '@/paraglide/messages.js';

export type UnitsPick = { unitIds: string[]; groupIds: string[] };
export type PickUnit = { id: string; name: string; plate: string; model: string };
export type PickGroup = { id: string; name: string; unitIds: string[] };

/** Group and unit ids share one list of options, so a group's value carries this in front. */
export const GROUP = 'group:';

export type UnitFilter = { query: string; model: string; groupId: string };

/** The units whose name or plate holds the search, within the model and the group filtered by. */
export function shownUnits<T extends PickUnit>(
  units: T[],
  groups: PickGroup[],
  { query, model, groupId }: UnitFilter,
): T[] {
  const q = query.trim().toLowerCase();
  const members = groups.find((g) => g.id === groupId)?.unitIds;
  return units.filter(
    (u) =>
      (u.name.toLowerCase().includes(q) || u.plate.toLowerCase().includes(q)) &&
      (!model || u.model === model) &&
      (!members || members.includes(u.id)),
  );
}

// Kept in fleet and name order, so the same pick always reads the same.
const inOrder = (list: { id: string }[], ids: Set<string>) =>
  list.filter((x) => ids.has(x.id)).map((x) => x.id);

const flip = (ids: string[], id: string) => {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return next;
};

/** A unit or a group, ticked or unticked. */
export function togglePick(
  units: PickUnit[],
  groups: PickGroup[],
  value: UnitsPick,
  picked: string,
): UnitsPick {
  if (picked.startsWith(GROUP)) {
    const id = picked.slice(GROUP.length);
    return { ...value, groupIds: inOrder(groups, flip(value.groupIds, id)) };
  }
  return { ...value, unitIds: inOrder(units, flip(value.unitIds, picked)) };
}

/** The listed units added to the pick; earlier picks stay. */
export function addUnits(units: PickUnit[], value: UnitsPick, listed: PickUnit[]): UnitsPick {
  const ids = new Set([...value.unitIds, ...listed.map((u) => u.id)]);
  return { ...value, unitIds: inOrder(units, ids) };
}

/** "All", "Van 3", "Vans", "Vans + 2 units", "2 groups + Van 3". */
export function unitsLabel(
  units: { id: string; name: string }[],
  groups: { id: string; name: string }[],
  { unitIds, groupIds }: UnitsPick,
): string {
  const one = (
    list: { id: string; name: string }[],
    ids: string[],
    many: (input: { count: number }) => string,
  ) =>
    ids.length === 0
      ? null
      : ids.length === 1
        ? (list.find((x) => x.id === ids[0])?.name ?? many({ count: 1 }))
        : many({ count: ids.length });
  const parts = [
    one(groups, groupIds, m.parts_text_groups),
    one(units, unitIds, m.parts_text_units),
  ].filter(Boolean);
  return parts.length === 0 ? m.common_select_all() : parts.join(' + ');
}
