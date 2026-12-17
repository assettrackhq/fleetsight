// A line too long for its box: clipped with a fade at rest, and scrolled round, a second copy
// following the first, while the pointer is on the copy field around it. Played through the Web
// Animations API rather than CSS, because the console's still-motion rule shortens every CSS
// animation to nothing, which an endless one would turn into a flicker.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { stillness } from '@/app/appearance';
import { SECOND_MS } from '@/domain/time';
import { cn } from '@/lib/cn';

const SPEED = 40; // px a second
const GAP = 24; // px between the end of the line and its copy, the `pl-6` below

export function Marquee({ text, className }: { text: string; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const [over, setOver] = useState(false);

  // A new text is measured again: its width is not the box's, which the observer alone watches.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text is the trigger
  useLayoutEffect(() => {
    const el = box.current;
    const content = line.current;
    if (!el) return;
    const measure = () => setOver((content?.offsetWidth ?? 0) > el.clientWidth);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    if (content) seen.observe(content);
    return () => seen.disconnect();
  }, [text]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new text changes the distance to travel
  useEffect(() => {
    const host = box.current?.closest<HTMLElement>('[data-copy]');
    const strip = line.current?.parentElement;
    if (!over || !host || !strip) return;
    let run: Animation | null = null;
    const start = () => {
      if (stillness()) return;
      const far = (line.current?.offsetWidth ?? 0) + GAP;
      run = strip.animate(
        [{ transform: 'translateX(0)' }, { transform: `translateX(-${far}px)` }],
        {
          duration: (far / SPEED) * SECOND_MS,
          iterations: Number.POSITIVE_INFINITY,
        },
      );
    };
    const stop = () => {
      run?.cancel();
      run = null;
    };
    host.addEventListener('pointerenter', start);
    host.addEventListener('pointerleave', stop);
    if (host.matches(':hover')) start();
    return () => {
      stop();
      host.removeEventListener('pointerenter', start);
      host.removeEventListener('pointerleave', stop);
    };
  }, [over, text]);

  return (
    <span
      ref={box}
      className={cn(
        'block min-w-0 overflow-hidden whitespace-nowrap',
        over && '[mask-image:linear-gradient(to_right,#000_80%,transparent)]',
        className,
      )}
    >
      <span className="inline-flex">
        <span ref={line}>{text}</span>
        {over ? (
          <span aria-hidden="true" className="pl-6">
            {text}
          </span>
        ) : null}
      </span>
    </span>
  );
}
