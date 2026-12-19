// The parts of a panel's frame: the folded strip, the title line and the buttons at its end.

import { Fragment, type ReactNode, type RefObject, useEffect, useId } from 'react';
import {
  ArrowUpRight,
  ChevronRight,
  Maximize2,
  Minimize2,
  PanelLeftOpen,
} from '@/components/icons';
import { Link, useGo } from '@/components/nav';
import { Button, CloseButton } from '@/components/ui/button';
import { rememberReturn } from '@/lib/back';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { MoreMenu } from './menu';

/** How far the row must scroll sideways to bring a pane into view; 0 when it already is. */
export function sidewaysShift(pane: DOMRect, row: DOMRect) {
  if (pane.left < row.left || pane.width > row.width) return pane.left - row.left;
  return pane.right > row.right ? pane.right - row.right : 0;
}

/**
 * A pane that just opened scrolls into view: on a phone it is otherwise off to the right. Sideways
 * only, in the row that scrolls: scrollIntoView also moves every scroller above it up or down,
 * the page included, which jumped the page under a task opening beside the board.
 */
export function useRevealSideways(self: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const pane = self.current;
    if (!enabled || !pane) return;
    let row = pane.parentElement;
    while (row && !/auto|scroll/.test(getComputedStyle(row).overflowX)) row = row.parentElement;
    if (!row) return;
    const left = sidewaysShift(pane.getBoundingClientRect(), row.getBoundingClientRect());
    if (left) row.scrollBy({ left, behavior: 'smooth' });
  }, [self, enabled]);
}

/** A folded pane: a strip with the name running down it, so it still says what it is. */
export function FoldedStrip({
  self,
  title,
  className,
  onUnfold,
  onClose,
}: {
  self: RefObject<HTMLElement | null>;
  title: ReactNode;
  className?: string;
  onUnfold: () => void;
  onClose?: () => void;
}) {
  const titleId = useId();
  useEffect(() => {
    self.current?.querySelector<HTMLElement>('button')?.focus();
  }, [self]);
  return (
    <section
      ref={self}
      data-folded=""
      aria-labelledby={titleId}
      className={cn(
        'pointer-events-auto flex max-h-full w-11 shrink-0 snap-start flex-col items-center gap-1',
        'overflow-hidden rounded-lg border border-border bg-card py-1.5 shadow-pop',
        className,
      )}
    >
      <Button
        variant="ghost"
        size="icon"
        onClick={onUnfold}
        aria-expanded={false}
        aria-label={m.kit_tip_unfold()}
        title={m.kit_tip_unfold()}
      >
        <PanelLeftOpen className="size-4" />
      </Button>
      {/* Its own padding matches the icon button's, so the name ends as far from the foot as the
          icon sits from the head. */}
      <button
        id={titleId}
        type="button"
        onClick={onUnfold}
        className="min-h-0 truncate px-1 py-2 text-body font-semibold [writing-mode:vertical-rl] hover:text-accent"
      >
        {title}
      </button>
      {onClose ? <CloseButton onClose={onClose} /> : null}
    </section>
  );
}

/** The title alone, or after the steps that led to it. */
export function PaneTitle({
  id,
  title,
  path,
  to,
  className = 'text-body',
}: {
  /** What the pane points `aria-labelledby` at, so it is named by its title. */
  id?: string;
  title: ReactNode;
  path?: { label: string; onSelect: () => void }[];
  to?: string;
  className?: string;
}) {
  if (!path?.length)
    return <Heading id={id} title={title} to={to} className={cn('flex-1', className)} />;
  return (
    <nav
      aria-label={m.kit_nav_path()}
      className={cn('flex min-w-0 flex-1 items-center gap-1', className)}
    >
      {path.map((step) => (
        <Fragment key={step.label}>
          <button
            type="button"
            onClick={step.onSelect}
            className="min-w-0 shrink-4 truncate text-muted-foreground hover:text-foreground"
          >
            {step.label}
          </button>
          <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </Fragment>
      ))}
      <Heading id={id} title={title} to={to} current />
    </nav>
  );
}

export function UnitPageMenu({ to }: { to: string }) {
  const navigate = useGo();
  return (
    <MoreMenu
      items={[
        {
          label: m.common_button_open_unit_page(),
          icon: <ArrowUpRight />,
          onSelect: () => {
            rememberReturn();
            navigate(to);
          },
        },
      ]}
    />
  );
}

export function FullButton({ full, onToggle }: { full: boolean; onToggle: () => void }) {
  const label = full ? m.kit_tip_exit_full_screen() : m.common_button_full_screen();
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onToggle}
      aria-pressed={full}
      aria-label={label}
      title={label}
    >
      {full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
    </Button>
  );
}

/** The pane's name, or a link to the page it opens in full; the way back to here is kept. */
function Heading({
  id,
  title,
  to,
  current = false,
  className,
}: {
  id?: string;
  title: ReactNode;
  to?: string;
  current?: boolean;
  className?: string;
}) {
  if (!to)
    return (
      <p
        id={id}
        aria-current={current ? 'page' : undefined}
        className={cn('min-w-0 truncate font-semibold', className)}
      >
        {title}
      </p>
    );
  return (
    <Link
      id={id}
      to={to}
      onClick={rememberReturn}
      aria-current={current ? 'page' : undefined}
      title={m.common_button_open_unit_page()}
      className={cn(
        'flex min-w-0 items-center gap-0.5 font-semibold text-accent hover:underline',
        className,
      )}
    >
      <span className="truncate">{title}</span>
      <ArrowUpRight className="size-3.5 shrink-0" />
    </Link>
  );
}
