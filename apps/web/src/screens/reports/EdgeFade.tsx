import { type ReactNode, useEffect, useRef } from 'react';
import { useScrollEdges } from '@/lib/useScrollEdges';

/**
 * Fades the right edge while the table has more columns behind it. The table is the one child and
 * scrolls itself, so the fade is read off that element rather than off a scroller of its own.
 */
export function EdgeFade({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const table = useRef<Element | null>(null);
  // Declared before useScrollEdges so this effect runs first and the hook finds the table.
  useEffect(() => {
    table.current = box.current?.firstElementChild ?? null;
  }, []);
  const more = useScrollEdges(table);
  return (
    <div ref={box} className="relative">
      {children}
      {more.after ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 z-10 w-10 bg-gradient-to-l from-card to-transparent"
        />
      ) : null}
    </div>
  );
}
