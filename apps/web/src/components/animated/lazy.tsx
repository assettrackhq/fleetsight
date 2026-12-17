// Hover animation costs motion, and motion is a third of the console's first load. So the glyphs
// live in their own chunk: an icon draws its still lucide shape at once and swaps to the animated
// one when that chunk lands, which an idle callback asks for as soon as the console has painted.
import { type ComponentType, useEffect, useRef, useSyncExternalStore } from 'react';
import { stillness } from '@/app/appearance';
import { cn } from '@/lib/cn';
import type { GlyphHandle } from './glyph';
import type * as glyphSet from './set.js';

type Glyphs = typeof glyphSet;

let loaded: Glyphs | null = null;
let asked: Promise<void> | null = null;
let failed = false;
const waiting = new Set<() => void>();

/** Every icon on the page reads one module, so the chunk is fetched once however many are drawn. */
const load = () =>
  (asked ??= import('./set.js').then(
    (set) => {
      loaded = set;
      for (const tell of waiting) tell();
    },
    // Forgotten, so the next hover or newly drawn icon asks again. Nobody is told: a render here
    // would ask again at once, for as long as the chunk stays out of reach.
    () => {
      asked = null;
      failed = true;
    },
  ));

const subscribe = (tell: () => void) => {
  waiting.add(tell);
  return () => void waiting.delete(tell);
};

/**
 * An icon with a still shape to draw until the animated one arrives. It plays when the button, link
 * or menu row it sits in is hovered, not just the glyph, or, given `play`, when that turns true and
 * not on hover; never for someone who asked their system for less motion.
 */
export const anim = (key: keyof Glyphs, Still: ComponentType<{ className?: string }>) =>
  function Icon({ className, play }: { className?: string; play?: boolean }) {
    const box = useRef<HTMLSpanElement>(null);
    const glyph = useRef<GlyphHandle>(null);
    const hovered = useRef(false);
    const glyphs = useSyncExternalStore(
      subscribe,
      () => loaded,
      () => null,
    );

    useEffect(() => {
      if (failed && !loaded) void load();
    }, []);

    const driven = play !== undefined;
    useEffect(() => {
      if (!driven) return;
      if (!glyphs) {
        void load();
        return;
      }
      if (play && !stillness()) glyph.current?.startAnimation();
      else glyph.current?.stopAnimation();
    }, [driven, play, glyphs]);

    useEffect(() => {
      const host = box.current?.closest('a, button, [role="menuitem"]') ?? box.current;
      if (!host || driven) return;
      const on = () => {
        if (stillness()) return;
        hovered.current = true;
        void load();
        glyph.current?.startAnimation();
      };
      const off = () => {
        if (!hovered.current) return;
        hovered.current = false;
        glyph.current?.stopAnimation();
      };
      host.addEventListener('mouseenter', on);
      host.addEventListener('mouseleave', off);
      return () => {
        host.removeEventListener('mouseenter', on);
        host.removeEventListener('mouseleave', off);
      };
    }, [driven]);

    // A hover that landed before the chunk did plays once the glyph has mounted.
    useEffect(() => {
      if (driven || !glyphs || !hovered.current || stillness()) return;
      glyph.current?.startAnimation();
    }, [driven, glyphs]);

    const Glyph = glyphs?.[key];
    return (
      <span ref={box} aria-hidden="true" className={cn('inline-flex size-4 shrink-0', className)}>
        {Glyph ? (
          <Glyph ref={glyph} size={16} className="size-full [&>svg]:size-full" />
        ) : (
          <Still className="size-full" />
        )}
      </span>
    );
  };

/** Asked for once the console has painted, so the first hover of a session already has the chunk. */
export function prefetchGlyphs() {
  const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 400));
  idle(() => void load());
}
