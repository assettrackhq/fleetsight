// "Badges in the list", over the real list so every line shows a change at once: the chosen badges
// in their order, one more from a searchable list, and Done. Each change is kept as it is made.

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { moveTo } from '@/components/domain/arrange';
import { GripVertical, PlusStill, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { ghostStyle } from '../events/drag';
import { BADGES_MOST, chosenChips, EVENTS } from './badges';
import { ChipPicker } from './ChipPicker';
import { type Chip, dropChip } from './chips';
import { useChipOrder, useLeaveOnEscape } from './order';

const STEP: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 };
const ROW = 'flex min-h-row items-center gap-2 rounded-md bg-muted/60 pl-2 pointer-coarse:min-h-11';

function Face({ chip }: { chip: Chip }) {
  return (
    <>
      <GripVertical className="size-3.5 shrink-0 text-muted-foreground" />
      {chip.icon ? <chip.icon className="size-3.5 shrink-0 text-muted-foreground" /> : null}
      <span className="min-w-0 truncate">{chip.label}</span>
    </>
  );
}

export function BadgeEditor({
  keys,
  onKeys,
  offer,
  error = null,
  onDone,
}: {
  keys: string[];
  onKeys: (next: string[]) => void;
  /** Every sensor the fleet reports; null until that is known. */
  offer: Chip[] | null;
  /** Why it is not known. */
  error?: string | null;
  onDone: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const wrap = useRef<HTMLElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const limit = useId();
  const chips = chosenChips(keys, offer ?? []);
  const { drag, start, shift } = useChipOrder(wrap, keys, onKeys, STEP);
  const order = drag ? moveTo(chips, drag.from, drag.over) : chips;
  const dragged = drag && chips[drag.from];
  const full = keys.length >= BADGES_MOST;
  useLeaveOnEscape(!picking, onDone);
  // The menu that opened this is gone, and focus with it. A full list's Add is off and takes none.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it opens
  useEffect(() => {
    const first = wrap.current?.querySelector<HTMLElement>('[data-chip]');
    (full ? first : add.current)?.focus();
  }, []);

  const remove = (key: string) => {
    onKeys(dropChip(keys, key));
    // The button that was pressed goes with its row; a full list's Add is off until this lands.
    requestAnimationFrame(() => add.current?.focus());
  };

  return (
    <section
      ref={wrap}
      aria-label={m.monitoring_title_badges()}
      className="grid shrink-0 gap-2 border-b border-border px-4 py-3"
    >
      <div className="flex items-baseline gap-2 text-label">
        <h3 className="font-medium">{m.monitoring_title_badges()}</h3>
        <span role="status" className="ml-auto tabular-nums text-muted-foreground">
          {m.monitoring_text_badges_count({ count: keys.length, most: BADGES_MOST })}
        </span>
      </div>
      {chips.length ? (
        <ol className={cn('grid gap-1 text-label', drag && 'select-none **:cursor-grabbing!')}>
          {order.map((chip, i) => (
            <li
              key={chip.key}
              data-slot={i}
              onPointerDown={(e) => start(e, chip.key, keys.indexOf(chip.key))}
              className={cn(
                ROW,
                'cursor-grab touch-none has-[[data-chip]:focus-visible]:outline-2 has-[[data-chip]:focus-visible]:outline-ring',
                chip.key === drag?.id && 'bg-transparent *:invisible',
              )}
            >
              <button
                type="button"
                data-chip={chip.key}
                aria-label={m.monitoring_field_badge({
                  name: chip.label,
                  place: i + 1,
                  count: chips.length,
                })}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                onKeyDown={(e) => shift(e, chip.key)}
                className="flex min-w-0 flex-1 cursor-grab items-center gap-2 self-stretch text-left outline-none"
              >
                <Face chip={chip} />
              </button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={m.common_tip_remove({ label: chip.label })}
                title={m.common_tip_remove({ label: chip.label })}
                onClick={() => remove(chip.key)}
              >
                <X className="size-3.5" />
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="flex items-center gap-2">
        <ChipPicker
          chips={keys}
          onChips={onKeys}
          offer={[EVENTS, ...(offer ?? [])]}
          instead={
            offer ? null : error ? (
              <Problem error={error} />
            ) : (
              <Skeletons n={3} className="my-1 h-control w-full" />
            )
          }
          most={BADGES_MOST}
          onOpenChange={setPicking}
        >
          <Button
            ref={add}
            size="sm"
            disabled={full}
            aria-describedby={full ? limit : undefined}
            icon={<PlusStill className="size-3.5" />}
          >
            {m.monitoring_button_add_badge()}
          </Button>
        </ChipPicker>
        {full ? (
          <span id={limit} className="min-w-0 text-caption text-muted-foreground">
            {m.monitoring_text_badges_most({ most: BADGES_MOST })}
          </span>
        ) : null}
        <Button size="sm" variant="accent" className="ml-auto" onClick={onDone}>
          {m.common_button_done()}
        </Button>
      </div>
      {drag && dragged
        ? createPortal(
            <div
              aria-hidden
              className={cn(
                ROW,
                'pointer-events-none fixed top-0 left-0 z-50 bg-card text-label shadow-pop',
              )}
              style={ghostStyle(drag)}
            >
              <Face chip={dragged} />
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}
