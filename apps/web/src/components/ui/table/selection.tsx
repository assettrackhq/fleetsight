// The bar a table's picked rows bring up, bottom centre: how many, what to do with them, and the way
// out. Escape clears the pick when nothing else holds the keys.
import { type ReactNode, useEffect, useRef } from 'react';
import { X } from '@/components/icons';
import { keysFree } from '@/lib/keys';
import { m } from '@/paraglide/messages.js';

export function SelectionBar({
  count,
  onClear,
  children,
}: {
  count: number;
  onClear: () => void;
  /** The actions, as buttons or menus. */
  children: ReactNode;
}) {
  const latest = useRef(onClear);
  latest.current = onClear;
  useEffect(() => {
    if (!count) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !keysFree(e)) return;
      latest.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [count]);
  if (!count) return null;
  return (
    <div
      role="toolbar"
      aria-label={m.common_text_selected({ count })}
      data-selection-bar
      className="enters fixed inset-x-0 bottom-4 z-40 mx-auto flex w-fit max-w-[calc(100vw-2rem)] items-center gap-1 rounded-lg border border-border bg-card py-1 pr-1 pl-3 shadow-pop"
    >
      <span className="pr-2 text-body font-medium tabular-nums">
        {m.common_text_selected({ count })}
      </span>
      {children}
      <button
        type="button"
        onClick={onClear}
        aria-label={m.common_tip_clear_selection()}
        title={m.common_tip_clear_selection()}
        className="ml-1 grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
