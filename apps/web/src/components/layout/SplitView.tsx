import { type ReactNode, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { readLocal, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';

/** Neither side may be dragged narrower than this. */
const MIN_PX = 360;
/** Every editor panel's one width: a form of fields reads no better wider. */
const EDITOR_PX = 400;

/**
 * A list with a pane beside it. On a wide screen a handle between them moves the split and the
 * width is remembered per page, unless the pane is an editor's, which keeps one width; on a phone
 * the pane covers the screen.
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
    }
)) {
  const storageKey = width.editor ? '' : width.storageKey;
  const initial = (!width.editor && width.initial) || 0.5;
  const box = useRef<HTMLDivElement>(null);
  const [share, setShare] = useState(() =>
    width.editor ? initial : Number(readLocal(storageKey, String(initial))) || initial,
  );

  function drag(e: React.PointerEvent<HTMLButtonElement>) {
    const el = box.current;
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
              onDoubleClick={() => {
                setShare(0.5);
                writeLocal(storageKey, '0.5');
              }}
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
              'fixed inset-0 z-40 flex bg-background lg:sticky lg:top-0 lg:z-auto lg:has-[[data-full]]:z-30 lg:h-sheet lg:w-[var(--pane)] lg:shrink-0 lg:bg-transparent [&>*]:max-w-none [&>*]:min-w-0 [&>*]:flex-1',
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
