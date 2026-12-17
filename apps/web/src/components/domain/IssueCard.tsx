// The one card the board and the library both use, read like an issue: whose unit and when on
// top, what it is under that, then its details on the left and what it holds on the right.
import type { AnchorHTMLAttributes, PointerEvent, ReactNode } from 'react';
import { Link } from '@/components/nav';
import { Skeleton } from '@/components/ui/feedback';
import { at, clock, dayShort } from '@/format';
import { cn } from '@/lib/cn';
import { Frames } from './Frames';
import { UnitVehicle } from './vehicle-icon';

/** The grid every page of these cards sits in: as many columns as fit, none narrower than 220px. */
export const CARD_GRID = 'grid gap-3 grid-cards';

// Controls on the card sit above the stretched title, so a press on one never opens the card.
const LIFT = '[&_a]:relative [&_a]:z-10 [&_button]:relative [&_button]:z-10';
const BOX =
  'relative flex flex-col overflow-hidden rounded-md border border-border bg-card shadow-card';
const LIFTED =
  'relative flex cursor-grab flex-col overflow-hidden rounded-xl bg-card shadow-card ring-1 ring-border transition-[translate,box-shadow] duration-150 hover:-translate-y-px hover:shadow-pop motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring';

export function IssueCard({
  frames,
  overlay,
  unit,
  at: when,
  corner,
  title,
  href,
  onOpen,
  footer,
  end,
  board = false,
  onPointerDown,
  titleProps,
  selected = false,
  dimmed = false,
}: {
  /** The first frame of each camera across the top; absent for a card without a picture. */
  frames?: { id: string; kind: string }[];
  /** Laid over the frames, such as the length. */
  overlay?: ReactNode;
  unit: { name: string; id?: string | null };
  /** ISO time. */
  at: string;
  /** Right of the top line: who has it, or a control. */
  corner?: ReactNode;
  title: string;
  /** Where the card leads; with neither this nor onOpen the card does not open. */
  href?: string;
  onOpen?: () => void;
  /** Bottom line, left: details. */
  footer?: ReactNode;
  /** Bottom line, right: counts and actions. */
  end?: ReactNode;
  /** The board's card: rounder, ringed, lifting under the pointer, and its links never dragged. */
  board?: boolean;
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void;
  /** Passed to the title link, the card's one focus stop: how the board names it and moves it. */
  titleProps?: AnchorHTMLAttributes<HTMLAnchorElement>;
  selected?: boolean;
  dimmed?: boolean;
}) {
  // The title is the card's one link, stretched over the whole card by its ::after, so the card
  // opens from anywhere while the controls in it stay separate targets in the focus order.
  const stretch =
    'mt-1 block truncate text-left text-body font-medium after:absolute after:inset-0 after:content-[""] focus-visible:outline-none';
  // On the board its links do not drag: the browser's own link drag would take the pointer away
  // from the card's.
  const pinned = board ? false : undefined;
  const name = href ? (
    <Link to={href} className={stretch} title={title} draggable={pinned} {...titleProps}>
      {title}
    </Link>
  ) : onOpen ? (
    <button type="button" onClick={onOpen} className={cn(stretch, 'w-full')} title={title}>
      {title}
    </button>
  ) : (
    <span className="mt-1 block truncate text-body font-medium" title={title}>
      {title}
    </span>
  );
  const opens = Boolean(href || onOpen);
  return (
    <article
      onPointerDown={onPointerDown}
      className={cn(
        board ? LIFTED : cn(BOX, 'transition-colors'),
        opens &&
          !board &&
          'hover:border-muted-foreground/40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
        selected && (board ? 'ring-2 ring-accent' : 'border-accent hover:border-accent'),
        dimmed && 'bg-subtle shadow-none [&_img]:opacity-60',
      )}
    >
      {frames ? <Frames files={frames}>{overlay}</Frames> : null}
      <div className="flex flex-1 flex-col px-3 py-2.5">
        {/* A container: a card too narrow for its corner drops the day, so the time stays whole. */}
        <div
          className={cn(
            '@container flex min-h-6 items-center gap-2 text-label text-muted-foreground',
            LIFT,
          )}
        >
          <UnitVehicle id={unit.id} size={16} className="-mr-1" />
          {unit.id ? (
            <Link
              to={`/units/${unit.id}`}
              draggable={pinned}
              className="min-w-0 truncate font-medium text-foreground hover:text-accent hover:underline"
            >
              {unit.name}
            </Link>
          ) : (
            <span className="min-w-0 truncate">{unit.name}</span>
          )}
          <span className="tabular-nums shrink-0" title={at(when)}>
            <span className={cn(corner && '@max-[14rem]:hidden')}>{`${dayShort(when)}, `}</span>
            {clock(when)}
          </span>
          {corner ? <span className="ml-auto flex shrink-0 items-center">{corner}</span> : null}
        </div>
        {name}
        {footer || end ? (
          <div
            className={cn(
              'mt-auto flex min-h-6 items-center gap-1.5 pt-1 text-label text-muted-foreground',
              board && '-mx-3 mt-2.5 border-border/60 border-t px-3 pt-2',
              LIFT,
            )}
          >
            <span className="flex min-w-0 flex-1 items-center gap-1">{footer}</span>
            {end ? <span className="flex shrink-0 items-center gap-1">{end}</span> : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

/** Cards still loading, in the card's shape. The picture is a plain placeholder rather than the
 *  frames' dark: a grid of dark boxes reads as a page gone black before it reads as loading. */
export function IssueSkeletons({ n, frames = false }: { n: number; frames?: boolean }) {
  return Array.from({ length: n }, (_, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: placeholders are interchangeable and have no identity
    <div key={i} className={BOX}>
      {frames ? <Skeleton className="aspect-video rounded-none" /> : null}
      <div className="space-y-2 px-3 py-2.5">
        <Skeleton className="h-3 w-1/2 rounded" />
        <Skeleton className="h-3.5 w-3/4 rounded" />
        <Skeleton className="h-3 w-1/3 rounded" />
      </div>
    </div>
  ));
}
