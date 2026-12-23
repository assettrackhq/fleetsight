// What each appearance option does, shown rather than named: a glyph beside every choice, drawn
// with the accent, theme, motion or separator it stands for.

import type { Appearance as Look } from '@routly/contract';
import { ACCENTS } from '@routly/contract/plain';
import type { ReactNode } from 'react';
import { Activity, Monitor, Moon, Pause, Sun } from '@/components/icons';
import { cn } from '@/lib/cn';

const ICON = 'size-3.5 shrink-0';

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
