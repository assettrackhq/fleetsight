// The detail pane as a window over the map: moved by its head, sized from its edges and corners,
// and found where it was left after a reload. On a phone it stays a pane in the row, as before.

import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { WIDE_PANE_WIDTH } from '@/components/ui/panel';
import { type Area, type Edge, fits, placed, type Rect, shape } from './geometry';

/** Under 40rem of map a pane already takes the whole width: there is nowhere to move it. */
const FREE_FROM = 640;
const KEY = 'fs.monitoring.window';

const HANDLES: [Edge, string][] = [
  ['n', 'inset-x-2 -top-1.5 h-1.5 cursor-ns-resize'],
  ['s', 'inset-x-2 -bottom-1.5 h-1.5 cursor-ns-resize'],
  ['w', 'inset-y-2 -left-1.5 w-1.5 cursor-ew-resize'],
  ['e', 'inset-y-2 -right-1.5 w-1.5 cursor-ew-resize'],
  ['nw', '-top-1.5 -left-1.5 size-3.5 cursor-nwse-resize'],
  ['ne', '-top-1.5 -right-1.5 size-3.5 cursor-nesw-resize'],
  ['sw', '-bottom-1.5 -left-1.5 size-3.5 cursor-nesw-resize'],
  ['se', '-bottom-1.5 -right-1.5 size-3.5 cursor-nwse-resize'],
];

/** What in the head stays a control: a press there is a click, never the start of a drag. */
const CONTROL = 'button, a, input, textarea, select, [role="button"], [role="menuitem"]';

function recall(key: string): Rect | null {
  try {
    const r = JSON.parse(localStorage.getItem(key) ?? 'null') as Rect | null;
    return r && [r.x, r.y, r.w, r.h].every(Number.isFinite) ? r : null;
  } catch {
    return null;
  }
}

function keep(key: string, r: Rect | null) {
  try {
    if (r) localStorage.setItem(key, JSON.stringify(r));
    else localStorage.removeItem(key);
  } catch {
    /* storage off: the window opens in its place next time */
  }
}

/** The row the panes float in, and how far the panes docked in it reach from its left edge. */
function measure(self: HTMLElement, row: HTMLElement): Area {
  const origin = row.getBoundingClientRect().left;
  let dock = 0;
  for (const child of row.children) {
    if (child === self) continue;
    const box = child.getBoundingClientRect();
    if (box.width > 0) dock = Math.max(dock, box.right - origin);
  }
  return { width: row.clientWidth, height: row.clientHeight, dock: Math.round(dock) };
}

/** Hands the pane the class it wears: the full window, or the wide pane's width on a phone. */
export function DetailWindow({
  children,
  storageKey = KEY,
  width,
}: {
  /** The width it first opens at, for a view that needs more than the docked pane's. */
  width?: number;
  children: (className: string) => ReactNode;
  /** Where the window's place is kept, for a view whose window is not Monitoring's. */
  storageKey?: string;
}) {
  const self = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Area | null>(null);
  const [stored, setStored] = useState(() => ({
    key: storageKey,
    rect: recall(storageKey),
  }));
  const saved = stored.key === storageKey ? stored.rect : recall(storageKey);
  if (stored.key !== storageKey) setStored({ key: storageKey, rect: saved });

  // The docked pane folds, steps and hides between 40 and 60rem, so its edge is watched too.
  useLayoutEffect(() => {
    const el = self.current;
    const row = el?.parentElement;
    if (!el || !row) return;
    const read = () => setArea(measure(el, row));
    const sizes = new ResizeObserver(read);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(row);
      for (const child of row.children) if (child !== el) sizes.observe(child);
    };
    const kids = new MutationObserver(() => {
      watch();
      read();
    });
    kids.observe(row, { childList: true });
    watch();
    read();
    return () => {
      sizes.disconnect();
      kids.disconnect();
    };
  }, []);

  const free = area !== null && area.width >= FREE_FROM;
  const stale = free && saved !== null && !fits(saved, area);
  // A map made too small for the remembered window puts it back in its place for good.
  useEffect(() => {
    if (!stale) return;
    setStored({ key: storageKey, rect: null });
    keep(storageKey, null);
  }, [stale, storageKey]);

  if (!free)
    return (
      <div ref={self} className="contents">
        {children(WIDE_PANE_WIDTH)}
      </div>
    );
  const rect = saved && !stale ? saved : placed(area, width);

  function start(event: ReactPointerEvent<HTMLElement>, edge: Edge) {
    if (event.button !== 0 || !area) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const from = rect;
    const { clientX, clientY, pointerId } = event;
    let last = from;
    target.setPointerCapture(pointerId);
    const move = (e: PointerEvent) => {
      last = shape(from, edge, e.clientX - clientX, e.clientY - clientY, area);
      setStored({ key: storageKey, rect: last });
    };
    const end = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      if (last !== from) keep(storageKey, last);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  }

  return (
    <div
      ref={self}
      className="pointer-events-none absolute [&>section>header]:cursor-move"
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      onPointerDown={(event) => {
        const target = event.target as Element;
        // A pane grown to full screen stays where it is.
        const head = self.current?.querySelector(':scope > section:not([data-full]) > header');
        if (head?.contains(target) && !target.closest(CONTROL)) start(event, '');
      }}
    >
      {children('size-full max-h-none sm:w-full')}
      {HANDLES.map(([edge, place]) => (
        <div
          key={edge}
          aria-hidden
          className={`pointer-events-auto absolute ${place}`}
          onPointerDown={(event) => start(event, edge)}
        />
      ))}
    </div>
  );
}
