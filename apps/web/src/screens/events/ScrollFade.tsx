import { type ReactNode, useRef } from 'react';
import { cn } from '@/lib/cn';
import { useScrollEdges } from '@/lib/useScrollEdges';

const FADE = 'pointer-events-none absolute inset-y-0 z-10 w-8 from-background to-transparent';

/** A row that scrolls sideways, with a fade at each edge that has more behind it. */
export function ScrollFade({ children, className }: { children: ReactNode; className?: string }) {
  const row = useRef<HTMLDivElement>(null);
  const more = useScrollEdges(row);
  return (
    <div className="relative">
      <div ref={row} className={cn('overflow-x-auto', className)}>
        {children}
      </div>
      {more.before ? <span aria-hidden className={cn(FADE, 'left-0 bg-gradient-to-r')} /> : null}
      {more.after ? <span aria-hidden className={cn(FADE, 'right-0 bg-gradient-to-l')} /> : null}
    </div>
  );
}
