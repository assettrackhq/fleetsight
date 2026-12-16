// The switches over the footage: which cameras, the map, the sensors and the messages.
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** A row of switches in one box, squared like the view switch at the top of a page. */
export function Bar({ children }: { children: ReactNode }) {
  return (
    <div className="inline-flex h-control max-w-full items-stretch divide-x divide-border overflow-x-auto rounded-md border border-border bg-card empty:hidden">
      {children}
    </div>
  );
}

export function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 px-3 text-label font-medium whitespace-nowrap transition-colors',
        on
          ? 'bg-accent/12 text-accent'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}
