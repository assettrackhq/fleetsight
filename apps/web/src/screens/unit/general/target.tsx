// Which units a view is for, chosen while it is edited: every unit, one group or one unit.

import type { Unit, UnitGroup, UnitView } from '@/api';
import { Row, Select } from '@/components/ui/field';
import { groupsOf } from '@/domain/unitGroups';
import { m } from '@/paraglide/messages.js';

type Target = NonNullable<UnitView['shownOn']>;
type Named = { id: string; name: string };

/** Null groups have not loaded: a group is called deleted only when the list says it is gone. */
export const targetName = (target: Target, units: Named[], groups: Named[] | null): string =>
  'unitId' in target
    ? (units.find((u) => u.id === target.unitId)?.name ?? m.unit_select_deleted_unit())
    : groups === null
      ? m.unit_select_unloaded_group()
      : (groups.find((g) => g.id === target.groupId)?.name ?? m.unit_select_deleted_group());

/** What a view's target reads as: All units, one group, this unit on its page or one named unit. */
export const scopeLabel = (
  target: Target | undefined,
  unitId: string | null,
  units: Named[],
  groups: Named[] | null,
): string => {
  if (!target) return m.unit_select_all_units();
  if (unitId && 'unitId' in target && target.unitId === unitId) return m.unit_select_this_unit();
  return targetName(target, units, groups);
};

/** What deleting a view costs: which units lose it, and that the Settings menu can bring it back. */
export const deleteMessage = (
  target: Target | undefined,
  units: Named[],
  groups: Named[] | null,
): string => {
  if (!target) return m.unit_dialog_delete_view_all();
  if ('unitId' in target)
    return m.unit_dialog_delete_view_unit({ unit: targetName(target, units, groups) });
  if (groups === null) return m.unit_dialog_delete_view_unloaded_group();
  return m.unit_dialog_delete_view_group({ group: targetName(target, units, groups) });
};

const keyOf = (target: Target | undefined) =>
  !target ? '' : 'unitId' in target ? `unit:${target.unitId}` : `group:${target.groupId}`;

/**
 * What a view may be given to. A unit's page offers the groups the unit is in, so a view does not
 * leave the page it is edited on; with the `fleet` every group is offered, and the view's own target
 * is kept in the list when it is another unit or is deleted.
 */
export function targetsFor(
  value: Target | undefined,
  unit: Named,
  groups: UnitGroup[] | null,
  fleet?: Named[],
): { key: string; label: string; target: Target | undefined }[] {
  const offered: Target[] = [
    { unitId: unit.id },
    ...(fleet ? (groups ?? []) : groupsOf(unit.id, groups ?? [])).map((g) => ({ groupId: g.id })),
  ];
  if (value && !offered.some((one) => keyOf(one) === keyOf(value))) offered.push(value);
  return [
    { key: '', label: m.unit_select_all_units(), target: undefined },
    ...offered.map((target) => ({
      key: keyOf(target),
      label:
        !fleet && 'unitId' in target
          ? m.unit_select_this_unit()
          : targetName(target, fleet ?? [], groups),
      target,
    })),
  ];
}

export function TargetField({
  value,
  unit,
  fleet,
  groups,
  onChange,
}: {
  value: Target | undefined;
  unit: Unit;
  fleet?: Unit[];
  groups: UnitGroup[] | null;
  onChange: (next: Target | undefined) => void;
}) {
  const targets = targetsFor(value, unit, groups, fleet);
  return (
    <Row label={m.unit_field_shown_on()}>
      <Select
        value={keyOf(value)}
        onChange={(e) => onChange(targets.find((t) => t.key === e.currentTarget.value)?.target)}
      >
        {targets.map((t) => (
          <option key={t.key} value={t.key}>
            {t.label}
          </option>
        ))}
      </Select>
    </Row>
  );
}
