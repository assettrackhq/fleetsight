// The chips on a unit's card, two a row, with separators across both to group them; a click on a
// value copies it. While editing, every picked chip shows, even one this unit has no value for, so
// it can be taken off; a chip moves by dragging it, by mouse or touch, or with Alt and the arrows;
// the first place adds more, and stays put as chips are added. Each change is saved as it is made,
// so Done, or Escape, only leaves.

import type { SensorTone } from '@routly/contract';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type Sensors, type Trips, type Unit, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { moveTo } from '@/components/domain/arrange';
import { TONE_TEXT } from '@/components/domain/sensors/look';
import { PlusStill, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { CopyField, CopyHint } from '@/components/ui/copy';
import { Marquee } from '@/components/ui/marquee';
import { Problem } from '@/components/ui/notice';
import { hasCamera, isCameraSensor } from '@/domain/camera';
import { ofDay } from '@/domain/period';
import { todayYmd } from '@/domain/time';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { ghostStyle, useDrag } from '../events/drag';
import { ChipPicker } from './ChipPicker';
import { type Chip, chipOfSensor, chipsOf, dropChip, isSeparator, shiftChip, tidy } from './chips';

const CELL = 'flex min-w-0 items-center gap-1 rounded-md bg-muted/60 px-2 py-1 text-label';
// An icon keeps its size and its value gives way; a sensor's name gives way to its value.
const term = (chip: Chip) => cn('min-w-0 truncate text-muted-foreground', chip.icon && 'shrink-0');
const reading = (chip: Chip) => cn('tabular-nums min-w-0 truncate', !chip.icon && 'shrink-0');
/** A sensor's tone colours its value; no tone leaves the value as every other chip's. */
const inTone = (tone: SensorTone | undefined) => (tone ? TONE_TEXT[tone] : undefined);
/** Alt with an arrow moves the focused chip a place along, or a row up or down. */
const STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 };

function Face({ chip, value, tone }: { chip: Chip; value: string; tone?: SensorTone }) {
  if (isSeparator(chip.key))
    return <span aria-hidden className="h-px flex-1 bg-muted-foreground/40" />;
  return (
    <>
      <span className={term(chip)}>
        {chip.icon ? <chip.icon className="size-3.5" /> : chip.label}
      </span>
      <span className={cn(reading(chip), inTone(tone))}>{value}</span>
    </>
  );
}

export function CardChips({
  unit,
  chips,
  onChips,
  editing,
  onEditing,
}: {
  unit: Unit;
  chips: string[];
  onChips: (next: string[]) => void;
  /** The whole card is edited at once: its chips here, its rows below. */
  editing: boolean;
  onEditing: (on: boolean) => void;
}) {
  const [picking, setPicking] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const { data: sensors, error: sensorsError } = useLoad<Sensors>(
    `/vehicles/${unit.id}/sensors`,
    POLL_MS.steady,
  );
  const known = sensors?.sensors ?? [];
  // The chips are one set for every unit: editing keeps them all, or a move would lose its place.
  const ofCamera = new Set(
    hasCamera(unit) || editing ? [] : known.filter(isCameraSensor).map((s) => chipOfSensor(s.key)),
  );
  const picked = chipsOf(chips, known).filter((c) => !ofCamera.has(c.key));
  // One read of today's trips for every trip chip, and none while no trip chip is picked.
  const today = ofDay(todayYmd());
  const { data: day, error: dayError } = useLoad<Trips>(
    picked.some((c) => c.group === 'trips')
      ? `/vehicles/${unit.id}/trips?from=${today.from}&to=${today.to}`
      : null,
    POLL_MS.slow,
  );
  const cells = picked.map((chip) => ({
    chip,
    value: chip.read({ unit, sensors: sensors?.sensors, trips: day?.trips }),
    tone: chip.tone?.({ unit, sensors: sensors?.sensors }),
  }));

  const { drag, start } = useDrag<number>(
    (x, y) => {
      for (const slot of wrap.current?.querySelectorAll<HTMLElement>('[data-slot]') ?? []) {
        const r = slot.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
          return Number(slot.dataset.slot);
      }
      return null;
    },
    (key, to) => onChips(moveTo(chips, chips.indexOf(key), to)),
    true,
  );
  // Where the dragged chip would land, the others closed up around it.
  const order = drag ? moveTo(cells, drag.from, drag.over) : cells;
  const dragged = drag && cells[drag.from];

  // Escape leaves editing, not the unit, which monitoring closes on Escape; the open picker and a
  // drag in hand each take their own Escape before this sees it.
  useEffect(() => {
    if (!editing || picking) return;
    const leave = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onEditing(false);
    };
    document.addEventListener('keydown', leave, true);
    return () => document.removeEventListener('keydown', leave, true);
  }, [editing, picking, onEditing]);

  // Focus goes to the first chip on the way in; the card takes it back on the way out.
  useEffect(() => {
    const first = wrap.current?.querySelector<HTMLElement>('[data-chip]');
    if (editing) (first ?? wrap.current?.querySelector<HTMLElement>('[data-add]'))?.focus();
  }, [editing]);

  // The picker unmounts with editing, so its open state must not outlive it.
  useEffect(() => {
    if (!editing) setPicking(false);
  }, [editing]);

  function shift(e: KeyboardEvent, key: string) {
    const by = e.altKey ? STEP[e.key] : undefined;
    if (!by) return;
    e.preventDefault();
    onChips(shiftChip(chips, key, by));
    // The moved chip is a new node where React put it, and focus does not follow on its own.
    requestAnimationFrame(() =>
      wrap.current?.querySelector<HTMLElement>(`[data-chip="${CSS.escape(key)}"]`)?.focus(),
    );
  }

  return (
    <div ref={wrap} className="px-4 py-2">
      <div className={cn('grid grid-cols-2 gap-1', drag && 'select-none **:cursor-grabbing!')}>
        {editing ? (
          <ChipPicker chips={chips} onChips={onChips} sensors={known} onOpenChange={setPicking}>
            <button
              type="button"
              data-add
              className={cn(
                CELL,
                'justify-center border border-border border-dashed bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <PlusStill className="size-3.5" />
              {m.common_button_add()}
            </button>
          </ChipPicker>
        ) : null}
        {!editing
          ? tidy(
              cells.filter((cell) => cell.value !== null),
              (cell) => isSeparator(cell.chip.key),
            ).map(({ chip, value, tone }) =>
              isSeparator(chip.key) ? (
                <hr key={chip.key} className="col-span-2 my-1 border-border" />
              ) : (
                <CopyField
                  key={chip.key}
                  as="dl"
                  text={value ?? ''}
                  title={chip.icon ? chip.label : undefined}
                  className={cn(CELL, 'pr-6')}
                >
                  <dt className={term(chip)}>
                    {chip.icon ? (
                      <>
                        <chip.icon className="size-3.5" />
                        <span className="sr-only">{chip.label}</span>
                      </>
                    ) : (
                      chip.label
                    )}
                  </dt>
                  <dd
                    className={cn('tabular-nums min-w-0', !chip.icon && 'shrink-0', inTone(tone))}
                  >
                    <Marquee text={value ?? ''} />
                  </dd>
                  <CopyHint className="absolute top-1/2 right-2 -translate-y-1/2" />
                </CopyField>
              ),
            )
          : order.map(({ chip, value, tone }, i) => (
              <div
                key={chip.key}
                data-slot={i}
                title={chip.label}
                onPointerDown={(e) => start(e, chip.key, chips.indexOf(chip.key))}
                className={cn(
                  CELL,
                  isSeparator(chip.key) && 'col-span-2',
                  'cursor-grab touch-none py-0.5 pe-0.5 outline-1 -outline-offset-1 outline-border outline-dashed has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-solid',
                  chip.key === drag?.id && 'bg-transparent *:invisible',
                )}
              >
                <button
                  type="button"
                  data-chip={chip.key}
                  aria-label={isSeparator(chip.key) ? chip.label : `${chip.label}: ${value ?? '—'}`}
                  aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"
                  onKeyDown={(e) => shift(e, chip.key)}
                  className="flex min-h-5 min-w-0 flex-1 cursor-grab items-center gap-1.5 py-0.5 outline-none"
                >
                  <Face chip={chip} value={value ?? '—'} tone={tone} />
                </button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative size-5 shrink-0 after:absolute after:-inset-1 after:content-[''] pointer-coarse:size-5"
                  aria-label={m.common_tip_remove({ label: chip.label })}
                  title={m.common_tip_remove({ label: chip.label })}
                  onClick={() => onChips(dropChip(chips, chip.key))}
                >
                  <X className="size-3" />
                </Button>
              </div>
            ))}
      </div>
      {drag && dragged
        ? createPortal(
            <div
              aria-hidden
              className={cn(CELL, 'pointer-events-none fixed top-0 left-0 z-50 bg-card shadow-pop')}
              style={ghostStyle(drag)}
            >
              <Face chip={dragged.chip} value={dragged.value ?? '—'} tone={dragged.tone} />
            </div>,
            document.body,
          )
        : null}
      {sensorsError || dayError ? <Problem error={sensorsError ?? dayError} /> : null}
    </div>
  );
}
