import { Fragment } from 'react';
import type { BoardCounts, Me } from '@/api';
import { isActive, landing, type NavItem, subLinks } from '@/app/nav';
import { ChevronRight } from '@/components/icons';
import { Link } from '@/components/nav';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Flyout } from './flyout.js';

const ROW =
  'group relative flex h-row w-full items-center rounded-lg px-2.5 text-body font-medium transition-colors';
/** The icons animate themselves on hover, so the row adds no motion of its own. */
const GLYPH = 'size-4 shrink-0';

/** A gap between an icon and a zero-width label still pushes the icon off centre, so it goes too. */
const rowClass = (collapsed: boolean, extra?: string) =>
  cn(ROW, collapsed ? 'justify-center gap-0' : 'gap-2.5', extra);

/** Labels stay mounted and fade: that is what makes the width animation read as one motion. */
const labelClass = (collapsed: boolean, extra?: string) =>
  cn(
    'truncate transition-[opacity,width] duration-150',
    collapsed ? 'w-0 flex-none opacity-0' : 'opacity-100',
    extra,
  );

/** One link with its own views or pages under it. The badge counts the cards still to look at. */
function Row({
  item,
  me,
  pathname,
  cards,
  collapsed,
  openState,
  onOpenChange,
}: {
  item: NavItem;
  me: Me;
  pathname: string;
  cards: BoardCounts | null;
  collapsed: boolean;
  /** What the chevron was last told to do for this row; undefined while nobody has touched it. */
  openState: boolean | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const active = isActive(item, pathname);
  const subs = subLinks(item, pathname, me);
  const subActive = subs.some((sub) => sub.on);
  // A section whose first page is gated opens on the first page the role may open instead.
  const to = landing(item, me);
  // Open on its own, so opening one row leaves the others as they were. Until the chevron is
  // used, a row opens itself when one of its own rows is the page, so a page elsewhere under the
  // same section marks none of them and the row stays shut.
  const open = !collapsed && subs.length > 0 && (openState ?? subActive);
  const badge = item.badge === 'cards' && cards ? cards.new : 0;
  const link = (
    <Link
      to={to}
      aria-current={active && !subActive ? 'page' : undefined}
      className={rowClass(
        collapsed,
        // The column is the page's grey, so a row is marked one step darker, not lighter.
        // With its sub-pages open the highlight belongs to the one picked, not to the parent too.
        cn(
          active
            ? open
              ? 'text-foreground'
              : 'bg-border/80 text-foreground'
            : 'text-muted-foreground hover:bg-border/50',
          // Room on the right for the chevron that sits over the row.
          subs.length > 0 && !collapsed && 'pr-7',
        ),
      )}
    >
      <span className="relative flex shrink-0">
        <item.icon className={GLYPH} />
        {badge && collapsed ? (
          <span className="absolute -top-1 -right-1 flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent/70" />
            <span className="relative inline-flex size-2 rounded-full bg-accent" />
          </span>
        ) : null}
      </span>
      {active ? (
        <span className="absolute top-1.5 bottom-1.5 -left-2 w-0.5 rounded-full bg-accent" />
      ) : null}
      <span className={labelClass(collapsed, collapsed ? undefined : 'flex-1')}>{item.label}</span>
      {badge && !collapsed ? (
        <span className="rounded-md bg-accent px-1.5 py-0.5 text-caption font-semibold text-accent-foreground tabular-nums">
          {badge}
        </span>
      ) : null}
    </Link>
  );
  if (collapsed)
    return (
      <Flyout trigger={link}>
        <Link
          to={to}
          className="flex h-row items-center rounded-md px-2 text-body font-medium hover:bg-border/50"
        >
          {item.label}
        </Link>
        <SubLinks subs={subs} />
      </Flyout>
    );
  if (subs.length === 0) return link;
  return (
    <div>
      <div className="relative">
        {link}
        {/* The chevron is its own control, so the list opens and shuts without leaving the page. */}
        <button
          type="button"
          onClick={() => onOpenChange(!open)}
          aria-expanded={open}
          aria-label={
            open
              ? m.shell_tip_hide_pages({ name: item.label })
              : m.shell_tip_show_pages({ name: item.label })
          }
          className="absolute inset-y-0 right-0 flex w-7 items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn('size-3.5 transition-transform duration-200', open && 'rotate-90')}
          />
        </button>
      </div>
      {/* 0fr to 1fr: the block measures its own content, so the rows below move with it in one
          motion instead of being pushed by a height that was guessed. It stays mounted, because
          a list mounted at the moment it opens has no height to animate from. */}
      <div
        inert={!open}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-200 ease-out',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="overflow-hidden">
          {/* The guide line sits under the icons, 10px of padding plus half a 16px glyph. */}
          <div className="mt-0.5 ml-4.5 space-y-px border-l border-border pl-2">
            <SubLinks subs={subs} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** A section's pages, with a caption over the first page of each run of one group. */
function SubLinks({ subs }: { subs: ReturnType<typeof subLinks> }) {
  return subs.map((sub, i) => (
    <Fragment key={sub.label}>
      {sub.group && sub.group !== subs[i - 1]?.group ? (
        <p className="truncate px-2 pt-2 pb-0.5 text-caption text-muted-foreground">{sub.group}</p>
      ) : null}
      <SubLink {...sub} />
    </Fragment>
  ));
}

/** One view or page of the screen above it, in the tree or in the rail's flyout. */
function SubLink({ label, to, on }: { label: string; to: string; on: boolean }) {
  return (
    <Link
      to={to}
      aria-current={on ? 'page' : undefined}
      className={cn(
        'flex h-row items-center truncate rounded-md px-2 text-body transition-colors',
        on
          ? 'bg-border/80 font-medium text-foreground'
          : 'text-muted-foreground hover:bg-border/50',
      )}
    >
      {label}
    </Link>
  );
}

export { Row };
