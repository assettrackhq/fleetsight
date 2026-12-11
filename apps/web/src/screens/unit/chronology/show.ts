import { useCallback, useEffect } from 'react';
import type { useSearchParams } from 'react-router-dom';
import { type Opened, writeOpen } from './open';

export type Show = (item: Opened | null, nextView?: 'map') => void;

/** Opens an item in the address, or closes the pane; `nextView` switches the view in the same step. */
export function useShow(setParams: ReturnType<typeof useSearchParams>[1]): Show {
  return useCallback(
    (item, nextView) =>
      setParams((p) => {
        if (item) p.set('open', writeOpen(item));
        else {
          p.delete('open');
          // A card closed at full screen: the next one opens beside the list again.
          p.delete('full');
        }
        if (nextView) p.set('view', nextView);
        return p;
      }),
    [setParams],
  );
}

/** Escape closes the open pane. */
export function useEscapeClose(open: string | null, show: Show) {
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => {
      // A menu or dialog that took the Escape for itself keeps the pane open.
      if (e.key === 'Escape' && !e.defaultPrevented) show(null);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open, show]);
}
