// What each appearance option does, shown rather than named: a glyph beside every choice, drawn
// with the size, corner, shadow or separator it stands for.

import { ACCENTS, BASES, type Appearance as Look } from '@fleetsight/contract';
import type { ReactNode } from 'react';
import { Activity, Monitor, Moon, Pause, Sun } from '@/components/icons';
import { cn } from '@/lib/cn';

const ICON = 'size-3.5 shrink-0';

/** Lines as far apart as a table's rows are at that density. */
function RowLines({ gap }: { gap: number }) {
  const ys = Array.from({ length: Math.floor(12 / gap) + 1 }, (_, i) => 1 + i * gap);
  return (
    <svg viewBox="0 0 14 14" className={ICON} aria-hidden>
      {ys.map((y) => (
        <line key={y} x1="1" x2="13" y1={y} y2={y} stroke="currentColor" strokeWidth="1.25" />
      ))}
    </svg>
  );
}

/** A box rounded as that corner setting rounds a card. */
function Corner({ radius }: { radius: number }) {
  return (
    <span
      aria-hidden
      className="size-3 shrink-0 border-[1.5px] border-current"
      style={{ borderRadius: radius }}
    />
  );
}

/** A card standing off the page as far as that setting lifts it. */
function Lift({ shadow }: { shadow: string }) {
  return (
    <span
      aria-hidden
      className="size-3 shrink-0 rounded-[3px] border border-border bg-card"
      style={{ boxShadow: shadow }}
    />
  );
}

/** A letter at the size that text setting draws it. */
function Letter({ px }: { px: number }) {
  return (
    <span
      aria-hidden
      className="w-3.5 text-center leading-none font-semibold"
      style={{ fontSize: px }}
    >
      A
    </span>
  );
}

/** A thousand as that separator prints it. */
function Thousand({ sample }: { sample: string }) {
  return (
    <span aria-hidden className="tabular-nums rounded-sm bg-muted px-1 text-caption leading-4">
      {sample}
    </span>
  );
}

const GLYPHS: { [K in keyof Look]?: Record<string, ReactNode> } = {
  theme: {
    light: <Sun className={ICON} />,
    dark: <Moon className={ICON} />,
    system: <Monitor className={ICON} />,
  },
  density: { comfortable: <RowLines gap={6} />, compact: <RowLines gap={4} /> },
  scale: { small: <Letter px={10} />, normal: <Letter px={12} />, large: <Letter px={15} /> },
  radius: {
    none: <Corner radius={0} />,
    sharp: <Corner radius={1} />,
    soft: <Corner radius={3.5} />,
    round: <Corner radius={6} />,
    wide: <Corner radius={9} />,
  },
  shadow: {
    flat: <Lift shadow="none" />,
    soft: <Lift shadow="0 1px 2px oklch(0 0 0 / 0.25)" />,
    raised: <Lift shadow="0 2px 5px oklch(0 0 0 / 0.4)" />,
  },
  base: Object.fromEntries(
    BASES.map((one) => [
      one,
      <span
        key={one}
        aria-hidden
        data-base={one}
        className="size-3 shrink-0 rounded-[3px] border border-border"
        // Neutral defines no tint of its own and would inherit the one picked.
        style={{ background: `oklch(0.7 ${one === 'neutral' ? '0 0' : 'var(--bc) var(--bh)'})` }}
      />,
    ]),
  ),
  motion: {
    system: <Monitor className={ICON} />,
    full: <Activity className={ICON} />,
    none: <Pause className={ICON} />,
  },
  thousands: {
    none: <Thousand sample="1000" />,
    space: <Thousand sample={'1 000'} />,
    comma: <Thousand sample="1,000" />,
  },
  accent: Object.fromEntries(
    ACCENTS.map((one) => [
      one,
      <span
        key={one}
        aria-hidden
        className="size-3 shrink-0 rounded-full"
        style={{
          // The organisation's own colour, the console's blue where it set none, whatever is picked.
          background:
            one === 'brand'
              ? 'var(--brand, var(--accent-swatch-blue))'
              : `var(--accent-swatch-${one})`,
        }}
      />,
    ]),
  ),
};

/** A field's options as a picker takes them, each with its glyph. */
export const withGlyphs = (field: keyof Look, options: { value: string; label: string }[]) =>
  options.map((o) => ({ ...o, icon: GLYPHS[field]?.[o.value] }));

/** The row's own icon for Accent: a dot in the accent picked now. */
export function AccentDot({ className }: { className?: string }) {
  return (
    <span className={cn(className, 'grid place-items-center')}>
      <span className="size-3 rounded-full bg-accent" />
    </span>
  );
}
