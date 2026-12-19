// A pane grown to cover its page's work area in place: the same element, so nothing in it reloads.
import { type RefObject, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { topOverlay } from '@/lib/keys';
import { useKeptSearchParams } from '@/lib/searchParams';

/** The gap a pane keeps from the map's edge and from the pane beside it, and a grown one around itself. */
export const PANE_GAP = 12;

/**
 * Whether Escape shrinks the full pane: only when nothing opened above the pane holds Escape.
 * A dialog the pane sits in (Settings) does not take it; a dialog or menu over the pane does.
 */
export function escapeShrinks(
  e: Pick<KeyboardEvent, 'key' | 'defaultPrevented'>,
  pane: Element | null,
  top: Element | null = topOverlay(),
): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented) return false;
  return !top || (!!pane && top.contains(pane));
}

/**
 * Whether the pane is full screen and the way to change it. A named pane keeps it in the URL
 * (`full=<pane>`), so a reload or a shared link opens it grown; an unnamed one keeps it to itself.
 */
export function useFull(pane: string | undefined, self: RefObject<HTMLElement | null>) {
  const [params, setParams] = useKeptSearchParams();
  const [own, setOwn] = useState(false);
  const full = pane ? params.get('full') === pane : own;
  const set = useCallback(
    (on: boolean) => {
      if (!pane) return setOwn(on);
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (on) next.set('full', pane);
          else next.delete('full');
          return next;
        },
        { replace: true },
      );
    },
    [pane, setParams],
  );

  // Esc restores the pane before anything else hears it: the map would close a level instead, and
  // inside Settings it must shrink the pane rather than close the dialog.
  useEffect(() => {
    if (!full) return;
    function onKey(e: KeyboardEvent) {
      if (!escapeShrinks(e, self.current)) return;
      e.preventDefault();
      e.stopPropagation();
      set(false);
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [full, self, set]);

  useLayoutEffect(() => {
    const el = self.current;
    if (!el || !full) return;
    // A fixed box is placed against its containing block, which an @container ancestor moves off
    // the viewport: measure where 0,0 lands and offset from there onto the work area.
    const sheet = el.closest('[data-sheet]') ?? document.documentElement;
    function place() {
      if (!el) return;
      el.style.top = '0px';
      el.style.left = '0px';
      const origin = el.getBoundingClientRect();
      const area = sheet.getBoundingClientRect();
      el.style.top = `${area.top - origin.top + PANE_GAP}px`;
      el.style.left = `${area.left - origin.left + PANE_GAP}px`;
      el.style.width = `${area.width - 2 * PANE_GAP}px`;
      el.style.height = `${area.height - 2 * PANE_GAP}px`;
    }
    place();
    // The page around may still be settling on a reload, and an ancestor sliding in is a containing
    // block only while it moves: follow the work area, and place again when anything stops.
    const watch = new ResizeObserver(place);
    watch.observe(sheet);
    watch.observe(document.body);
    const events = ['scroll', 'animationend', 'transitionend'] as const;
    for (const name of events) window.addEventListener(name, place, true);
    return () => {
      watch.disconnect();
      for (const name of events) window.removeEventListener(name, place, true);
      for (const key of ['top', 'left', 'width', 'height'] as const) el.style[key] = '';
    };
  }, [full, self]);

  return [full, set] as const;
}
