// The shell every panel that floats over the map wears: one head, one close button, a body that scrolls.
// Every panel is the same width, bar a detail beside a list, and folds sideways to a strip.

import {
  type ComponentProps,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { ArrowLeft, ChevronDown, Maximize2, Minimize2, PanelLeft } from '@/components/icons';
import { FlatHost } from '@/components/layout/ContentContext';
import { Button, CloseButton } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { useFull } from './full';
import type { MenuItem } from './menu';
import { FoldedStrip, FullButton, PaneTitle, UnitPageMenu, useRevealSideways } from './panel-parts';
import { ScrollArea } from './scroll';

/**
 * One width for every pane, measured on the monitoring area (an @container): a phone gets all
 * of it, a desktop exactly a quarter, so four panes fill the map and a fifth scrolls.
 */
export const PANE_WIDTH = 'w-[calc(100cqw-1.5rem)] sm:w-[max(17.5rem,calc((100cqw-3.75rem)/4))]';

/** The detail opened from a list beside it, half as wide again, so video and charts have room. */
export const WIDE_PANE_WIDTH = 'sm:w-[max(17.5rem,calc((100cqw-3.75rem)*3/8))]';

export function Panel({
  title,
  path,
  onBack,
  titleTo,
  actions,
  menu,
  onClose,
  focus,
  pane,
  footer,
  scroll = true,
  foldable = true,
  expandable = true,
  flat = false,
  className,
  children,
}: {
  /** One line, the same in every pane: what it is, never a second line under it. */
  title: ReactNode;
  /** The steps that led to this pane, before its title, each one going back to itself. */
  path?: { label: string; onSelect: () => void }[];
  /** One step up, as an arrow before the path, for a pane that steps through levels. */
  onBack?: () => void;
  /** The title as a link with ↗ to the page it opens in full. The page offers a way back here. */
  titleTo?: string;
  /** Buttons for the thing shown, before the ones every pane has: search, share, download. */
  actions?: ReactNode;
  /**
   * The pane's ⋯: its settings, after its own buttons. Given as a function, it takes full screen
   * into itself, for a pane too narrow to spare the button.
   */
  menu?: ReactNode | ((full: MenuItem) => ReactNode);
  onClose?: () => void;
  /** The unit page for what this pane shows, in its ⋯. The page offers a way back to this view. */
  focus?: string;
  /** The pane's name in `full=`, so a link opens it full screen; unnamed, it grows only here. */
  pane?: string;
  /** Pinned under the body, because the button it holds must not scroll away. */
  footer?: ReactNode;
  /** False for a body that scrolls a part of itself, keeping its controls in place above. */
  scroll?: boolean;
  /** False for a pane that sits beside a list, where folding it would only leave a gap. */
  foldable?: boolean;
  /** False for a pane that steps through levels rather than grows: no full screen button. */
  expandable?: boolean;
  /** The Settings window's detail view: no card, no folding, a back row and a sticky footer. */
  flat?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [folded, setFolded] = useState(false);
  const self = useRef<HTMLElement>(null);
  const titleId = useId();
  const foldId = useId();
  const [full, setFull] = useFull(pane, self);
  const fullItem: MenuItem = {
    label: full ? m.kit_tip_exit_full_screen() : m.common_button_full_screen(),
    icon: full ? <Minimize2 /> : <Maximize2 />,
    onSelect: () => setFull(!full),
  };
  // Only a closable pane was opened, so only that one scrolls into view; a fixed pane, like a
  // board's column, would drag its row sideways.
  useRevealSideways(self, onClose !== undefined);
  const stripped = folded && !full;
  const wasStripped = useRef(false);
  useEffect(() => {
    if (wasStripped.current === stripped) return;
    wasStripped.current = stripped;
    if (!stripped) document.getElementById(foldId)?.focus();
  }, [stripped, foldId]);
  if (flat)
    return (
      <section
        ref={self}
        aria-labelledby={titleId}
        className={cn('flex min-h-0 flex-1 flex-col', className)}
      >
        <header className="flex min-h-head shrink-0 items-center gap-2">
          {onBack ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label={m.common_button_back()}
              title={m.common_button_back()}
              className="-ml-1.5"
            >
              <ArrowLeft className="size-4" />
            </Button>
          ) : null}
          <PaneTitle
            id={titleId}
            title={title}
            path={path}
            to={titleTo}
            className="flex-1 text-title"
          />
          {actions}
          {typeof menu === 'function' ? menu(fullItem) : menu}
          {focus ? <UnitPageMenu to={focus} /> : null}
        </header>
        <div className={cn('flex-1', footer && 'pb-12')}>{children}</div>
        {footer ? (
          <div className="sticky -bottom-3 z-10 -mx-3 -mt-12 -mb-3 flex h-12 shrink-0 items-center justify-end gap-2 border-t border-border bg-card px-3">
            {footer}
          </div>
        ) : null}
      </section>
    );
  if (stripped)
    return (
      <FoldedStrip
        self={self}
        title={title}
        className={className}
        onUnfold={() => setFolded(false)}
        onClose={onClose}
      />
    );
  return (
    <section
      ref={self}
      className={cn(
        'pointer-events-auto flex max-h-full min-h-0 shrink-0 snap-start flex-col overflow-hidden',
        'rounded-lg border border-border bg-card shadow-pop',
        PANE_WIDTH,
        className,
        full && 'fixed z-30 max-h-none',
      )}
      data-full={full || undefined}
      aria-labelledby={titleId}
    >
      <header
        className={cn(
          'flex shrink-0 items-center gap-1.5 border-b border-border h-head pr-2',
          onBack ? 'pl-2' : 'pl-4',
        )}
      >
        {onBack ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label={m.common_button_back()}
            title={m.common_button_back()}
          >
            <ArrowLeft className="size-4" />
          </Button>
        ) : null}
        <PaneTitle id={titleId} title={title} path={path} to={titleTo} />
        {actions}
        {typeof menu === 'function' ? menu(fullItem) : menu}
        {focus ? <UnitPageMenu to={focus} /> : null}
        {typeof menu === 'function' || !expandable ? null : (
          <FullButton full={full} onToggle={() => setFull(!full)} />
        )}
        {foldable && !full ? (
          <Button
            id={foldId}
            variant="ghost"
            size="icon"
            onClick={() => setFolded(true)}
            aria-expanded
            aria-label={m.kit_tip_fold()}
            title={m.kit_tip_fold()}
          >
            <PanelLeft className="size-4" />
          </Button>
        ) : null}
        {onClose ? <CloseButton onClose={onClose} /> : null}
      </header>
      {scroll ? (
        <ScrollArea className="flex-1">{children}</ScrollArea>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      )}
      {footer ? <div className="shrink-0 border-t border-border px-4 py-2">{footer}</div> : null}
    </section>
  );
}

/**
 * A block inside a pane that opens and closes on its own head: details, location, comments.
 * New kinds of information (weather, say) are one more of these, not a new layout. Without a
 * title it is a plain block, for the item's own row above the groups.
 */
export function PaneSection({
  title,
  count,
  open: initial = true,
  children,
}: {
  /** The block's heading; omit it for a block with no group title. */
  title?: string;
  count?: number;
  open?: boolean;
  children: ReactNode;
}) {
  const flat = useContext(FlatHost);
  if (flat)
    return (
      <section className="grid border-b border-border py-2 last:border-0">
        {title ? (
          <h3 className="flex items-baseline gap-2 pb-1.5 text-body font-semibold">
            {title}
            {count !== undefined ? (
              <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
            ) : null}
          </h3>
        ) : null}
        {children}
      </section>
    );
  if (!title)
    return <section className="grid border-b border-border last:border-0">{children}</section>;
  return (
    <details open={initial} className="group border-b border-border last:border-0">
      <summary className="flex w-full summary-reset items-center gap-2 px-4 py-2 text-left text-label font-semibold tracking-wide text-muted-foreground uppercase hover:bg-subtle">
        <span className="flex-1">{title}</span>
        {count !== undefined ? <span className="tabular-nums font-normal">{count}</span> : null}
        <ChevronDown className="size-3.5 group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}

/** A title that is its own field: it reads as text until hovered or focused. */
export function TitleInput({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      aria-label={m.common_term_name()}
      {...props}
      className={cn(
        '-mx-1.5 w-full rounded-md bg-transparent px-1.5 py-1 outline-none placeholder:text-foreground hover:bg-muted focus:bg-muted focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    />
  );
}
