import { instantOf, instantsOf, wallAt } from '@routly/contract/plain';
import { Fragment, useEffect, useRef, useState } from 'react';
import { HOUR_MS, MINUTE_MS, SECOND_MS } from '@/domain/time';
import { timeZone } from '@/format';
import { m } from '@/paraglide/messages.js';

const PARTS = [
  { name: 'hours', tip: m.unit_tip_hours, ms: HOUR_MS, max: 23, of: (d: Date) => d.getUTCHours() },
  {
    name: 'minutes',
    tip: m.unit_tip_minutes,
    ms: MINUTE_MS,
    max: 59,
    of: (d: Date) => d.getUTCMinutes(),
  },
  {
    name: 'seconds',
    tip: m.unit_tip_seconds,
    ms: SECOND_MS,
    max: 59,
    of: (d: Date) => d.getUTCSeconds(),
  },
] as const;

/** A moment as hours, minutes and seconds: each part takes typing, the arrow keys or a scroll. */
export function MomentField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  // The reader's clock read as UTC, so the parts come off it with the UTC getters.
  const at = new Date(wallAt(value, timeZone()));
  return (
    <span className="tabular-nums inline-flex items-center" title={label}>
      {PARTS.map((part, i) => (
        <Fragment key={part.name}>
          {i ? <span>:</span> : null}
          <TimePart
            label={part.tip({ label })}
            shown={part.of(at)}
            max={part.max}
            onSet={(n) => onChange(typedMoment(value, (n - part.of(at)) * part.ms))}
            onStep={(n) => onChange(value + (n - part.of(at)) * part.ms)}
          />
        </Fragment>
      ))}
    </span>
  );
}

/**
 * The moment whose clock reads `by` more than the one at `value`, the nearer of two in an hour shown
 * twice. A step counts elapsed time instead, so holding an arrow key crosses a clock change.
 */
export function typedMoment(value: number, by: number): number {
  const zone = timeZone();
  const wall = wallAt(value, zone) + by;
  const [first = instantOf(wall, zone), second = first] = instantsOf(wall, zone);
  return Math.abs(second - value) < Math.abs(first - value) ? second : first;
}

/** The number a typed draft stands for, if it is a whole part in range. */
export function typedPart(draft: string | null, max: number): number | null {
  if (draft === null || draft === '') return null;
  const n = Number(draft);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : null;
}

/** The part a step lands on: from a valid typed draft, or from what the field shows. */
export function steppedPart(
  draft: string | null,
  shown: number,
  delta: number,
  max: number,
): number {
  return (typedPart(draft, max) ?? shown) + delta;
}

function TimePart({
  label,
  shown,
  max,
  onSet,
  onStep,
}: {
  label: string;
  shown: number;
  max: number;
  /** A whole part typed in. */
  onSet: (n: number) => void;
  /** An arrow key or a scroll, which may run past the part's range. */
  onStep: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const step = useRef<(delta: number) => void>(() => {});
  step.current = (delta) => {
    setDraft(null);
    onStep(steppedPart(draft, shown, delta, max));
  };
  // Attached by hand: React's wheel listener is passive, and the pane would scroll instead.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let rolled = 0;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      // A mouse notch is one step; a trackpad's small deltas add up to one.
      if (Math.abs(e.deltaY) >= 50) return step.current(-Math.sign(e.deltaY));
      rolled += e.deltaY;
      const n = Math.trunc(rolled / 40);
      rolled -= n * 40;
      if (n) step.current(-n);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const commit = () => {
    const n = typedPart(draft, max);
    if (n !== null) onSet(n);
    setDraft(null);
  };
  return (
    <input
      ref={box}
      aria-label={label}
      inputMode="numeric"
      maxLength={2}
      value={draft ?? String(shown).padStart(2, '0')}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.currentTarget.value.replace(/\D/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          step.current(e.key === 'ArrowUp' ? 1 : -1);
        } else if (e.key === 'Enter') e.currentTarget.blur();
      }}
      className="w-[2.2ch] cursor-ns-resize rounded-sm bg-transparent text-center outline-none hover:bg-card focus:bg-card focus:ring-1 focus:ring-accent"
    />
  );
}
