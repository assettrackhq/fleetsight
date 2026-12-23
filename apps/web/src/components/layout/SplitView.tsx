import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';
import { readLocal, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { useSheetSlot } from './Page';

/** Neither side may be dragged narrower than this. */
const MIN_PX = 360;
/** Every editor panel's one width: a form of fields reads no better wider. */
const EDITOR_PX = 400;
/** A pane laid over the list starts at the golden section: the smaller part of the sheet's width. */
const OVERLAY_SHARE = 0.382;
/**
 * On a phone the pane already covers the screen: grown to full screen it keeps that box, instead of
 * the sheet's that full.ts measures (its inline sizes are overridden). Either way it stops above
 * the credit under every screen (TownsCredit, `h-6`): a pane names places too.
 */
const PHONE_FULL =
  'max-lg:[&>[data-full]]:inset-0! max-lg:[&>[data-full]]:bottom-6! max-lg:[&>[data-full]]:size-auto!';

/**
 * Sets `--sheet-above` on the split: how far below the top of its sheet it starts, for `h-sheet`.
 * Read after every render, since a notice shown or gone above moves the split without resizing it.
 */
function useSheetAbove(box: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = box.current;
    const sheet = el?.closest('[data-sheet]');
    if (!el || !sheet) return;
    const measure = () => {
      const top =
        sheet.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(sheet).paddingTop);
      const above = el.getBoundingClientRect().top + sheet.scrollTop - top;
      el.style.setProperty('--sheet-above', `${Math.max(0, above)}px`);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(sheet);
    return () => watch.disconnect();
  });
}

/**
 * A list with a pane beside it. On a wide screen a handle between them moves the split and the
 * width is remembered per page, unless the pane is an editor's, which keeps one width; on a phone
 * the pane covers the screen. Laid over (`overlay`), the pane does not take the list's width: it
 * is docked to the right of the page's sheet, over its filters too, and the list stays as it was.
 */
export function SplitView({
  aside,
  fill = false,
  children,
  ...width
}: {
  aside: ReactNode | null;
  /** Takes its parent's height instead of scrolling with the page; the list scrolls inside. */
  fill?: boolean;
  children: ReactNode;
} & (
  | { editor: true }
  | {
      editor?: never;
      /** Where this page's pane width is kept, so each page remembers its own. */
      storageKey: string;
      /** The pane's share of the width until someone drags it. */
      initial?: number;
      /** Lay the pane over the page's sheet, docked right, instead of beside the list. Inside a Page only. */
      overlay?: boolean;
    }
)) {
  const storageKey = width.editor ? '' : width.storageKey;
  const overlay = !width.editor && width.overlay === true;
  const initial = (!width.editor && width.initial) || (overlay ? OVERLAY_SHARE : 0.5);
  const box = useRef<HTMLDivElement>(null);
  const slot = useSheetSlot();
  useSheetAbove(box);
  const [share, setShare] = useState(() =>
    width.editor ? initial : Number(readLocal(storageKey, String(initial))) || initial,
  );

  function drag(e: React.PointerEvent<HTMLButtonElement>) {
    const el = overlay ? slot : box.current;
    if (!el) return;
    e.preventDefault();
    // Capture so a release outside the window still ends the drag instead of leaving it live.
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const clamp = (x: number) =>
      Math.min(rect.width - MIN_PX, Math.max(MIN_PX, rect.right - x)) / rect.width;
    let last = share;
    const move = (ev: PointerEvent) => {
      last = clamp(ev.clientX);
      setShare(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      document.body.style.cursor = '';
      writeLocal(storageKey, String(last));
    };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function reset() {
    setShare(initial);
    writeLocal(storageKey, String(initial));
  }

  if (overlay)
    return (
      <>
        {children}
        {/* Until the page's slot has mounted there is nowhere to put the pane: it waits one render
            rather than mounting beside the list and again over it. */}
        {aside && slot
          ? createPortal(
              <div
                className={cn(
                  'pointer-events-auto absolute inset-y-0 right-0 flex w-full border-l border-border bg-background p-3 shadow-pop max-lg:fixed max-lg:inset-0 max-lg:bottom-6 max-lg:z-40 max-lg:p-0 lg:w-[var(--pane)] lg:has-[[data-full]]:w-full lg:has-[[data-full]]:border-l-0 lg:[&:has([data-full])>button]:hidden [&>*]:max-w-none [&>*]:min-w-0 [&>*]:flex-1',
                  PHONE_FULL,
                )}
                style={{ '--pane': `${share * 100}%` } as React.CSSProperties}
              >
                <button
                  type="button"
                  aria-label={m.shell_tip_resize_pane()}
                  title={m.shell_tip_drag_to_resize()}
                  onPointerDown={drag}
                  onDoubleClick={reset}
                  className="group absolute inset-y-0 left-0 hidden w-3 cursor-col-resize place-items-center lg:grid"
                >
                  <span className="h-10 w-1 rounded-full bg-border transition-colors group-hover:bg-accent" />
                </button>
                {aside}
              </div>,
              slot,
            )
          : null}
      </>
    );

  return (
    <div ref={box} className={cn('flex items-start', fill && 'h-full min-h-0 items-stretch')}>
      <div className={cn('min-w-0 flex-1', fill && 'min-h-0')}>{children}</div>
      {aside ? (
        <>
          {width.editor ? null : (
            <button
              type="button"
              aria-label={m.shell_tip_resize_pane()}
              title={m.shell_tip_drag_to_resize()}
              onPointerDown={drag}
              onDoubleClick={reset}
              className={cn(
                'group sticky top-0 hidden h-sheet w-3 shrink-0 cursor-col-resize place-items-center lg:grid',
                fill && 'h-auto',
              )}
            >
              <span className="h-10 w-1 rounded-full bg-border transition-colors group-hover:bg-accent" />
            </button>
          )}
          <div
            className={cn(
              // Sticky makes a stack of its own: a pane grown to full screen inside must lift it over the list.
              'fixed inset-0 bottom-6 z-40 flex bg-background lg:sticky lg:top-0 lg:bottom-auto lg:z-auto lg:has-[[data-full]]:z-30 lg:h-sheet lg:w-[var(--pane)] lg:shrink-0 lg:bg-transparent [&>*]:max-w-none [&>*]:min-w-0 [&>*]:flex-1',
              PHONE_FULL,
              fill && 'lg:h-auto',
              width.editor && 'lg:ml-3',
            )}
            style={
              {
                '--pane': width.editor ? `${EDITOR_PX}px` : `${share * 100}%`,
              } as React.CSSProperties
            }
          >
            {aside}
          </div>
        </>
      ) : null}
    </div>
  );
}
