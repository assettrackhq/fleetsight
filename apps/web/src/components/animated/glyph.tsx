import { useAnimation } from 'motion/react';
import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { useImperativeHandle } from 'react';

import { cn } from '@/lib/cn';

export type Controls = ReturnType<typeof useAnimation>;

export interface GlyphHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

export interface GlyphProps extends HTMLAttributes<HTMLDivElement> {
  size?: number;
  ref?: Ref<GlyphHandle>;
}

/** What `glyph` returns: a lucide-shaped component the caller plays through its ref. */
export type AnimatedGlyph = (props: GlyphProps) => ReactNode;

/** The console's one curve, `--ease-out` in index.css, for a motion that goes somewhere and lands. */
export const EASE = [0.16, 1, 0.3, 1] as const;

/**
 * The attributes every icon's root svg shares; only height and width follow `size`. The icon is
 * decoration beside a label the caller already renders, so it is hidden from assistive tech —
 * which is why `noSvgWithoutTitle` is off for this directory: the rule cannot see through a spread.
 */
export const BOX = {
  'aria-hidden': true,
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  strokeWidth: 2,
  viewBox: '0 0 24 24',
  xmlns: 'http://www.w3.org/2000/svg',
} as const;

/**
 * The box and the handle every animated icon shares. `draw` returns the icon's own svg, bound to
 * the controls it is handed; `start` replaces the plain jump to the `animate` variant where an icon
 * plays a sequence. Hover is the caller's: `icons.tsx` listens on the button or row the glyph sits
 * in, not on this box, so nothing here reads pointer events.
 */
export function glyph(
  name: string,
  draw: (controls: Controls, size: number) => ReactNode,
  start?: (controls: Controls) => void,
) {
  // biome-ignore lint/correctness/noComponentHookFactories: making components is this helper's job
  function Glyph({ className, size = 28, ref, ...props }: GlyphProps) {
    const controls = useAnimation();

    useImperativeHandle(ref, () => ({
      startAnimation: () => (start ? start(controls) : void controls.start('animate')),
      stopAnimation: () => void controls.start('normal'),
    }));

    return (
      <div className={cn(className)} {...props}>
        {draw(controls, size)}
      </div>
    );
  }

  Glyph.displayName = name;
  return Glyph;
}
