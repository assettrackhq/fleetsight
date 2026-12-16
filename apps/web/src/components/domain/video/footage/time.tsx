import { Fragment, useEffect, useRef, useState } from 'react';
import { HOUR_MS, MINUTE_MS, SECOND_MS } from '@/domain/time';
import { m } from '@/paraglide/messages.js';

const PARTS = [
  { name: 'hours', tip: m.unit_tip_hours, ms: HOUR_MS, max: 23, of: (d: Date) => d.getHours() },
  {
    name: 'minutes',
    tip: m.unit_tip_minutes,
    ms: MINUTE_MS,
    max: 59,
    of: (d: Date) => d.getMinutes(),
  },
  {
    name: 'seconds',
    tip: m.unit_tip_seconds,
    ms: SECOND_MS,
    max: 59,
    of: (d: Date) => d.getSeconds(),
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
  const at = new Date(value);
  return (
    <span className="tabular-nums inline-flex items-center" title={label}>
      {PARTS.map((part, i) => (
        <Fragment key={part.name}>
          {i ? <span>:</span> : null}
          <TimePart
            label={part.tip({ label })}
            shown={part.of(at)}
            max={part.max}
            onStep={(n) => onChange(value + n * part.ms)}
            onSet={(n) => onChange(value + (n - part.of(at)) * part.ms)}
          />
        </Fragment>
      ))}
    </span>
  );
}

function TimePart({
  label,
  shown,
  max,
  onStep,
  onSet,
}: {
  label: string;
  shown: number;
  max: number;
  onStep: (n: number) => void;
  onSet: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const step = useRef(onStep);
  step.current = onStep;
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
    const n = Number(draft);
    if (draft !== null && draft !== '' && Number.isInteger(n) && n >= 0 && n <= max) onSet(n);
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
          onStep(e.key === 'ArrowUp' ? 1 : -1);
        } else if (e.key === 'Enter') e.currentTarget.blur();
      }}
      className="w-[2.2ch] cursor-ns-resize rounded-sm bg-transparent text-center outline-none hover:bg-card focus:bg-card focus:ring-1 focus:ring-accent"
    />
  );
}
