// The units a fleet-wide screen reads, on a chip beside its date range: groups first, then units.
// None picked is every unit.

import * as Popover from '@radix-ui/react-popover';
import { useState } from 'react';
import { ChevronDown } from '@/components/icons';
import { base, CHIP, POPUP, POPUP_HEIGHT, useLayer } from '@/components/ui/field/shared';
import { popupKeyDown } from '@/components/ui/setting-rows';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { UnitPicker } from './UnitPicker';
import { type PickGroup, type PickUnit, type UnitsPick, unitsLabel } from './unitPick';

export type { UnitsPick };
export { unitsLabel };

export function UnitsField({
  units,
  groups = [],
  value,
  onChange,
  pickGroups,
  one,
  oneGroup = false,
  groupsError,
  onRetryGroups,
}: {
  units: PickUnit[];
  groups?: PickGroup[];
  value: UnitsPick;
  onChange: (next: UnitsPick) => void;
  pickGroups?: boolean;
  /** Exactly one unit, and a pick closes the list. */
  one?: boolean;
  /** Exactly one group: the same picker, with unit choices and filters left out. */
  oneGroup?: boolean;
  /** The groups request failed: the picker says so and offers the retry. */
  groupsError?: string | null;
  onRetryGroups?: () => void;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={cn(base, CHIP)}>
        <span className="text-muted-foreground">
          {oneGroup ? m.common_term_group() : one ? m.common_term_unit() : m.common_term_units()}
        </span>
        <span aria-hidden className="h-4 w-px bg-border" />
        <span className="max-w-48 truncate font-medium">
          {oneGroup && value.groupIds.length === 0
            ? m.common_badge_none()
            : unitsLabel(units, groups, value)}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          onKeyDown={popupKeyDown}
          className={cn(
            POPUP,
            POPUP_HEIGHT,
            'max-w-[calc(100vw-1rem)] min-w-[var(--radix-popper-anchor-width)] overflow-y-auto p-1',
          )}
        >
          <UnitPicker
            units={units}
            groups={groups}
            value={value}
            onChange={(next) => {
              if (one || oneGroup) setOpen(false);
              onChange(next);
            }}
            pickGroups={pickGroups}
            one={one}
            oneGroup={oneGroup}
            groupsError={groupsError}
            onRetryGroups={onRetryGroups}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
