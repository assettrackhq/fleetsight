// Every chip there is, searchable and in groups, each ticked while it is on the card: ticking adds
// one at the end, unticking takes it off. A separator is not ticked, since a card may hold any
// number: each click adds one more. The order is the card's own, arranged there.

import * as Popover from '@radix-ui/react-popover';
import { type ReactNode, useState } from 'react';
import type { Sensor } from '@/api';
import { Minus, PlusStill } from '@/components/icons';
import { SearchField } from '@/components/ui/field';
import { POPUP, POPUP_HEIGHT, useLayer } from '@/components/ui/field/shared';
import { MENU_ROW, MenuCheck } from '@/components/ui/menu';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { addSeparator, type Chip, type ChipGroup, catalogue, dropChip } from './chips';

const GROUPS: [ChipGroup, string][] = [
  ['status', m.common_term_status()],
  ['trips', m.monitoring_title_trips_today()],
  ['sensors', m.common_term_sensors()],
  ['other', m.monitoring_term_other()],
];

const CAPTION = 'px-2.5 pt-1.5 pb-1 text-label text-muted-foreground';

export function ChipPicker({
  chips,
  onChips,
  sensors,
  offer,
  instead,
  most = Number.POSITIVE_INFINITY,
  onOpenChange,
  children,
}: {
  chips: string[];
  onChips: (next: string[]) => void;
  /** The unit's sensors, offered beside every other chip and the separator. */
  sensors?: Sensor[];
  /** These chips alone, for a place that is not a unit's card. */
  offer?: Chip[];
  /** Stands where the chips would while there is nothing to offer yet: loading, or why not. */
  instead?: ReactNode;
  /** How many may be picked; at that many, the ones not picked are off. */
  most?: number;
  onOpenChange: (open: boolean) => void;
  /** What opens it. */
  children: ReactNode;
}) {
  const layer = useLayer();
  const [find, setFind] = useState('');
  const needle = find.trim().toLowerCase();
  const all = (offer ?? catalogue(sensors ?? [])).filter((c) =>
    c.label.toLowerCase().includes(needle),
  );
  const line = m.monitoring_term_separator();
  const lines = !offer && line.toLowerCase().includes(needle);
  const search = offer ? m.events_field_search_sensors() : m.monitoring_field_search_chips();
  return (
    <Popover.Root
      onOpenChange={(open) => {
        setFind('');
        onOpenChange(open);
      }}
    >
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          // Escape closes the picker alone, not the unit under it, which monitoring closes on Escape.
          onEscapeKeyDown={(e) => e.stopPropagation()}
          className={cn(POPUP, POPUP_HEIGHT, 'flex w-64 flex-col')}
        >
          <div className="border-b border-border p-1.5">
            <SearchField
              autoFocus
              value={find}
              onChange={(e) => setFind(e.currentTarget.value)}
              placeholder={search}
              aria-label={search}
            />
          </div>
          <div className="min-h-0 overflow-y-auto p-1">
            {GROUPS.map(([group, title]) => {
              const rows = all.filter((c) => c.group === group);
              const withLine = group === 'other' && lines;
              return rows.length || withLine ? (
                <div key={group}>
                  {offer ? null : <p className={CAPTION}>{title}</p>}
                  {rows.map((c) => {
                    const on = chips.includes(c.key);
                    return (
                      <MenuCheck
                        key={c.key}
                        label={
                          <>
                            {c.icon ? <c.icon className="size-3.5 text-muted-foreground" /> : null}
                            {c.label}
                          </>
                        }
                        checked={on}
                        disabled={!on && chips.length >= most}
                        onChange={() => onChips(on ? dropChip(chips, c.key) : [...chips, c.key])}
                      />
                    );
                  })}
                  {withLine ? (
                    <button
                      type="button"
                      className={MENU_ROW}
                      onClick={() => onChips(addSeparator(chips))}
                    >
                      <PlusStill className="text-muted-foreground" />
                      <span className="flex items-center gap-2">
                        <Minus className="size-3.5! text-muted-foreground" />
                        {line}
                      </span>
                    </button>
                  ) : null}
                </div>
              ) : null;
            })}
            {instead ? <div className="px-1.5 py-1">{instead}</div> : null}
            {instead || all.length || lines ? null : (
              <p className={CAPTION}>{m.common_empty_nothing_matches()}</p>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
