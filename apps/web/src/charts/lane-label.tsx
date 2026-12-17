// What a sensor lane writes over itself: its name in the top-left corner and its reading beside the
// ring at the cursor. While the ring sits over that corner the name follows the reading instead, so
// the two never cover each other.

import { X } from '@/components/icons';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export function LaneLabel({
  label,
  tone,
  reading,
  y,
  left,
  flip,
  crowded,
  onRemove,
}: {
  label: string;
  tone: string;
  reading: string;
  /** The ring's height down the lane, in percent. */
  y: number;
  /** The ring's place across the lane, as a CSS length; none without a cursor in view. */
  left?: string;
  /** The reading goes to the ring's left, near the plot's right edge. */
  flip: boolean;
  crowded: boolean;
  onRemove?: () => void;
}) {
  const chip =
    'group inline-flex h-4 max-w-[60%] shrink-0 items-center whitespace-nowrap gap-1 rounded-sm bg-card/80 pr-1 text-caption leading-4 text-muted-foreground';
  const dot = <span className="size-2 rounded-full" style={{ background: tone }} />;
  // Removable, the whole name is the button, its hit area padded past the chip: the dot alone was
  // too small to hit. The dot turns into a × on hover, focus or touch.
  const name = onRemove ? (
    <button
      type="button"
      aria-label={m.events_tip_take_off_chart({ sensor: label })}
      title={m.events_tip_take_off_chart({ sensor: label })}
      onClick={onRemove}
      className={cn(
        chip,
        'pointer-events-auto relative cursor-pointer after:absolute after:-inset-1.5 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
      )}
    >
      <span className="grid size-4 shrink-0 place-items-center">
        <span className="contents group-hover:hidden group-focus-visible:hidden [@media(hover:none)]:hidden">
          {dot}
        </span>
        <X className="hidden size-3 group-hover:block group-focus-visible:block [@media(hover:none)]:block" />
      </span>
      <span className="truncate">{label}</span>
    </button>
  ) : (
    <span className={chip}>
      <span className="grid size-4 shrink-0 place-items-center">{dot}</span>
      <span className="truncate">{label}</span>
    </span>
  );
  if (left === undefined) return name;
  const pill = (
    <span
      aria-hidden="true"
      className="tabular-nums whitespace-nowrap rounded-sm bg-card px-1 text-caption leading-4 font-semibold text-foreground"
    >
      {reading}
    </span>
  );
  // Beside the ring and held inside the lane: under it near the top, over it near the bottom.
  const at = {
    left,
    top: `clamp(0px, calc(${y}% - 8px), calc(100% - 16px))`,
    translate: flip ? 'calc(-100% - 8px) 0' : '8px 0',
  };
  return crowded ? (
    <span
      className="pointer-events-none absolute flex w-max items-center gap-1 *:max-w-none"
      style={at}
    >
      {flip ? name : pill}
      {flip ? pill : name}
    </span>
  ) : (
    <>
      {name}
      <span className="pointer-events-none absolute flex" style={at}>
        {pill}
      </span>
    </>
  );
}
