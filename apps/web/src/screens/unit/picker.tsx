// What the Telemetry chart draws: the unit's sensors and its device's number and on/off parameters,
// searchable, each ticked while it is a lane. The chart takes five at a time, so the others wait
// while five are on it.

import * as Popover from '@radix-ui/react-popover';
import { useMemo, useState } from 'react';
import { TONES } from '@/charts/tones';
import { type Picked, toggled } from '@/components/domain/timeline';
import { ChevronDown } from '@/components/icons';
import { SearchField } from '@/components/ui/field';
import { base, CHIP, POPUP } from '@/components/ui/field/shared';
import { MenuCheck } from '@/components/ui/menu';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import type { Item } from './params';

const CAPTION = 'px-2.5 pt-1.5 pb-1 text-label text-muted-foreground';

/** Drops picks no current item can draw, so stale keys never fill the five lanes. */
export function prunePicks(items: Item[], picked: Picked[]): Picked[] {
  const known = new Set(items.map((i) => i.key));
  return picked.filter(
    (p) => known.has(p.key) && Number.isInteger(p.slot) && p.slot >= 0 && p.slot < TONES.length,
  );
}

export function TelemetryPicker({
  items,
  picked,
  onPicked,
}: {
  items: Item[];
  picked: Picked[];
  onPicked: (next: Picked[]) => void;
}) {
  const [find, setFind] = useState('');
  const known = useMemo(() => prunePicks(items, picked), [items, picked]);
  const needle = find.trim().toLowerCase();
  const found = items.filter((i) => i.label.toLowerCase().includes(needle));
  const charted = known.length;
  // A pick the period has no data for stays stored until another takes its lane.
  const flip = (item: Item) => {
    const next = toggled(known, item.key);
    const away = picked.filter(
      (p) => !items.some((i) => i.key === p.key) && !next.some((n) => n.slot === p.slot),
    );
    onPicked([...next, ...away]);
  };
  const groups: [string, Item[]][] = [
    [m.common_term_sensors(), found.filter((i) => !i.param)],
    [m.unit_term_parameters(), found.filter((i) => i.param)],
  ];
  return (
    <Popover.Root onOpenChange={() => setFind('')}>
      <Popover.Trigger aria-label={m.common_term_sensors()} className={cn(base, CHIP)}>
        <span className="text-muted-foreground">{m.common_term_sensors()}</span>
        <span aria-hidden className="h-4 w-px bg-border" />
        <span className="tabular-nums font-medium">{charted}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            POPUP,
            'flex max-h-[min(28rem,var(--radix-popover-content-available-height))] w-64 flex-col',
          )}
        >
          <div className="border-b border-border p-1.5">
            <SearchField
              autoFocus
              value={find}
              onChange={(e) => setFind(e.currentTarget.value)}
              placeholder={m.unit_field_search_telemetry()}
              aria-label={m.unit_field_search_telemetry()}
            />
          </div>
          <div className="min-h-0 overflow-y-auto p-1">
            {groups.map(([title, rows]) =>
              rows.length ? (
                <div key={title}>
                  <p className={CAPTION}>{title}</p>
                  {rows.map((item) => {
                    const on = known.some((p) => p.key === item.key);
                    const full = !on && charted >= TONES.length;
                    return (
                      <div key={item.key} title={full ? m.events_tip_five_at_a_time() : undefined}>
                        <MenuCheck
                          checked={on}
                          disabled={full}
                          onChange={() => flip(item)}
                          label={
                            item.param ? (
                              <span className="font-mono text-caption text-muted-foreground">
                                {item.label}
                              </span>
                            ) : (
                              item.label
                            )
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              ) : null,
            )}
            {found.length ? null : <p className={CAPTION}>{m.common_empty_nothing_matches()}</p>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
