// Page chrome: one row of back arrow or icon, title, tabs and actions, over the grey sheet.
// Filters belong to the content, so they open the sheet instead of crowding the header.

import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ArrowLeft, type Icon } from '@/components/icons';
import { Link } from '@/components/nav';
import { returnTo } from '@/lib/back';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export function Page({
  icon: Icon,
  title,
  back,
  actions,
  tabs,
  filters,
  narrow = false,
  children,
}: {
  icon: Icon;
  title: ReactNode;
  back?: { to: string; label: string };
  actions?: ReactNode;
  /** Sibling views of the same page, beside the title. */
  tabs?: ReactNode;
  /** What narrows the content: the first row of the sheet, not the header. */
  filters?: ReactNode;
  /** A page read top to bottom: its content is capped and centred, the header is not. */
  narrow?: boolean;
  children: ReactNode;
}) {
  // Opened in full from a pane on the map: the way back is to that view, panes and all.
  const map = returnTo();
  if (map) back = { to: map, label: m.shell_tip_back_to_map() };
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      {/* Title, actions and filters on the white of the frame; the screen itself is the grey
          rounded sheet under them, and only it scrolls. */}
      <PageHeader icon={Icon} title={title} back={back} tabs={tabs} actions={actions} />
      <SheetSlot.Provider value={slot}>
        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* The gutter is kept so content does not jump sideways when the scrollbar appears. */}
          <Sheet className="flex flex-col gap-3 overflow-y-auto overscroll-none p-3 pr-[max(0px,calc(0.75rem-var(--scrollbar,0px)))] [scrollbar-gutter:stable] [&>*]:shrink-0">
            {narrow ? (
              <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-3 [&>*]:shrink-0">
                {filters ? (
                  <div className="flex flex-wrap items-center gap-2">{filters}</div>
                ) : null}
                {children}
              </div>
            ) : (
              <>
                {filters ? (
                  <div className="flex flex-wrap items-center gap-2">{filters}</div>
                ) : null}
                {children}
              </>
            )}
          </Sheet>
          {/* Where a pane laid over the sheet goes: the sheet's own box, filters and all. It is a
          [data-sheet] too, so a pane grown to full screen from here measures the same area. Above
          the sheet's own layers (a card's links, the search suggestions at z-40). */}
          <div
            ref={setSlot}
            data-sheet
            className="pointer-events-none absolute inset-0 z-[41] mx-1 mb-1 overflow-hidden rounded-xl empty:hidden max-lg:mx-0 max-lg:mb-0 max-lg:rounded-b-none"
          />
        </div>
      </SheetSlot.Provider>
    </div>
  );
}

const SheetSlot = createContext<HTMLElement | null>(null);

/** The box over this page's sheet that a pane is laid into; null outside a page or before it mounts. */
export function useSheetSlot() {
  return useContext(SheetSlot);
}

/** Title, tabs and actions over the sheet: one height on every page, tabs or not. */
export function PageHeader({
  icon: Icon,
  title,
  back,
  tabs,
  actions,
}: {
  icon: Icon;
  title: ReactNode;
  back?: { to: string; label: string };
  tabs?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    // 12 + 32 + 8: the title sits on the sidebar's logo row and the sheet starts level with its search.
    <div className="shrink-0 px-4 pt-3 pb-2 sm:px-5">
      {/* Title, filters and actions in one row, left to right. */}
      <div className="flex min-h-control flex-wrap items-center gap-2">
        <h1 className="mr-2 flex items-center gap-2 text-heading font-semibold">
          {/* On a detail screen the way back takes the icon's place, so it costs no row. */}
          {back ? (
            <Link
              to={back.to}
              aria-label={back.label}
              title={back.label}
              className="-ml-1.5 grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ArrowLeft className="size-4.5" />
            </Link>
          ) : (
            <Icon className="size-4.5 text-muted-foreground" />
          )}
          {title}
        </h1>
        {tabs}
        {actions}
      </div>
    </div>
  );
}

/** The grey rounded panel a screen's content sits on, under the white frame. */
export function Sheet({ className, children }: { className?: string; children: ReactNode }) {
  const self = useRef<HTMLDivElement>(null);
  // The height inside the padding, for h-sheet: whatever sits above the sheet (the acting banner, a
  // header that wraps) is already taken off it, which a sum over the window cannot know.
  useLayoutEffect(() => {
    const el = self.current;
    if (!el) return;
    const watch = new ResizeObserver(([entry]) => {
      if (entry) el.style.setProperty('--sheet-height', `${entry.contentRect.height}px`);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div
      ref={self}
      // A pane grown to full screen covers this box: see components/ui/full.ts.
      data-sheet
      className={cn(
        'mx-1 mb-1 min-h-0 flex-1 rounded-xl bg-background max-lg:mx-0 max-lg:mb-0 max-lg:rounded-b-none',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-title font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Grid({ cols = 4, children }: { cols?: 2 | 3 | 4; children: ReactNode }) {
  const map = {
    2: 'sm:grid-cols-2',
    3: 'sm:grid-cols-2 lg:grid-cols-3',
    4: 'sm:grid-cols-2 xl:grid-cols-4',
  };
  return <div className={cn('grid grid-cols-1 gap-3', map[cols])}>{children}</div>;
}
