// The units a fleet-wide screen reads, on a chip beside its date range: groups first, then units.
// None picked is every unit.

import * as Popover from '@radix-ui/react-popover';
import { useState } from 'react';
import { ChevronDown } from '@/components/icons';
import { base, CHIP, POPUP } from '@/components/ui/field/shared';
import { Options } from '@/components/ui/setting-rows';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { UnitVehicle } from './vehicle-icon';

/** The "All" row's value: no unit id is empty. */
const ALL = '';
/** Group and unit ids share one list of options, so a group's value carries this in front. */
const GROUP = 'group:';

export type UnitsPick = { unitIds: string[]; groupIds: string[] };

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

export function UnitsField({
  units,
  groups = [],
  value,
  onChange,
  one,
}: {
  units: { id: string; name: string }[];
  groups?: { id: string; name: string }[];
  value: UnitsPick;
  onChange: (next: UnitsPick) => void;
  /** Exactly one unit: no "All", no groups, and a pick closes the list. */
  one?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Kept in fleet and name order, so the same pick always reads the same.
  const flip = <T extends { id: string }>(list: T[], ids: string[], id: string) =>
    list.filter((x) => (x.id === id ? !ids.includes(id) : ids.includes(x.id))).map((x) => x.id);
  const toggle = (picked: string) => {
    if (one) {
      setOpen(false);
      return onChange({ unitIds: [picked], groupIds: [] });
    }
    if (picked === ALL) return onChange({ unitIds: [], groupIds: [] });
    if (picked.startsWith(GROUP))
      return onChange({
        ...value,
        groupIds: flip(groups, value.groupIds, picked.slice(GROUP.length)),
      });
    onChange({ ...value, unitIds: flip(units, value.unitIds, picked) });
  };
  const none = value.unitIds.length === 0 && value.groupIds.length === 0;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={one ? m.common_term_unit() : m.common_term_units()}
        className={cn(base, CHIP)}
      >
        <span className="text-muted-foreground">
          {one ? m.common_term_unit() : m.common_term_units()}
        </span>
        <span aria-hidden className="h-4 w-px bg-border" />
        <span className="max-w-48 truncate font-medium">{unitsLabel(units, groups, value)}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            POPUP,
            'max-h-[min(24rem,var(--radix-popover-content-available-height))] min-w-56 overflow-y-auto p-1',
          )}
        >
          <Options
            options={[
              ...(one ? [] : [{ value: ALL, label: m.common_select_all() }]),
              ...(one ? [] : groups).map((g) => ({
                value: GROUP + g.id,
                label: g.name,
                group: m.common_term_groups(),
              })),
              ...units.map((u) => ({
                value: u.id,
                label: u.name,
                icon: <UnitVehicle id={u.id} size={16} />,
                group: groups.length && !one ? m.common_term_units() : undefined,
              })),
            ]}
            on={(id) =>
              id === ALL
                ? none
                : id.startsWith(GROUP)
                  ? value.groupIds.includes(id.slice(GROUP.length))
                  : value.unitIds.includes(id)
            }
            onPick={toggle}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
