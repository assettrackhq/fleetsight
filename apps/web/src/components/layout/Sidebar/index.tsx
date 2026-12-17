// The links with the open-card badge, and one card when something needs a person.
// Brand and search on top, the account at the foot. Collapsed it becomes an icon rail.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { BoardCounts, Me } from '@/api';
import { PanelLeft } from '@/components/icons';
import { Link } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Brand } from '../Brand';
import { CommandPalette } from '../CommandPalette';
import type { FrameNav, SidebarCard } from '../Frame';
import { UserMenu } from '../TopBar';
import { Appearance } from './appearance.js';
import { Row } from './row.js';

/** Longer than a list takes to open (duration-200 in row.tsx), so its end is still heard. */
const OPEN_MS = 400;

export function Sidebar({
  me,
  nav,
  collapsed = false,
  onToggle,
  cards,
  card,
  installName,
  scope,
  onSignOut,
}: {
  me: Me;
  nav: FrameNav;
  /** What the links act on, such as which organisation, under the search; the rail leaves it out. */
  scope?: ReactNode;
  collapsed?: boolean;
  onToggle: () => void;
  cards: BoardCounts | null;
  card: SidebarCard | null;
  installName: string;
  onSignOut: () => void;
}) {
  const { pathname } = useLocation();
  /** Per row, and only once its chevron has been used: the rest follow the page. */
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const setOpen = (to: string, open: boolean) => setOpened((prev) => ({ ...prev, [to]: open }));
  // Settings lists a dozen pages under its row; the card would push the open one out of view.
  const inSettings = pathname.startsWith('/settings');
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav || !pathname) return;
    const page = () => nav.querySelector('[aria-current="page"]');
    // By hand, not scrollIntoView, which also scrolls the boxes above the list.
    const show = () => {
      const row = page()?.getBoundingClientRect();
      const box = nav.getBoundingClientRect();
      if (!row) return;
      if (row.top < box.top) nav.scrollTop += row.top - box.top;
      else if (row.bottom > box.bottom) nav.scrollTop += row.bottom - box.bottom;
    };
    show();
    // The page's row has no room to come into view while its list opens, so once more when that
    // list has opened; only for this change of page, so opening another group later moves nothing.
    const opened = (e: TransitionEvent) => {
      const row = page();
      if (e.propertyName !== 'grid-template-rows' || !row || !(e.target as Node).contains(row))
        return;
      stop();
      show();
    };
    const stop = () => {
      nav.removeEventListener('transitionend', opened);
      clearTimeout(timer);
    };
    nav.addEventListener('transitionend', opened);
    const timer = setTimeout(stop, OPEN_MS);
    return stop;
  }, [pathname]);

  return (
    <aside
      className={cn(
        'flex h-full shrink-0 flex-col overflow-hidden bg-card',
        'transition-[width] duration-200 ease-out',
        // The rail is the logo with the same 12px either side it has when the menu is open, so its
        // centre, 26px in, is the line every icon, the search glyph and the avatar sit on.
        collapsed ? 'w-[52px]' : 'w-[220px]',
      )}
    >
      {collapsed ? (
        // Same row height as the open header, so the logo stays put when the menu folds.
        <div className="flex h-head shrink-0 items-end px-3">
          <Brand name={installName} onExpand={onToggle} />
        </div>
      ) : (
        <div className="flex h-head shrink-0 items-end gap-1 pr-2.5 pl-3">
          <span className="min-w-0 flex-1">
            <Brand name={installName} />
          </span>
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggle}
            aria-label={m.shell_tip_collapse_menu()}
            title={m.shell_tip_collapse_menu()}
            className="text-muted-foreground"
          >
            <PanelLeft className="size-4" />
          </Button>
        </div>
      )}
      <div className="shrink-0 px-2 pt-2">
        <CommandPalette me={me} useHits={nav.useHits} opened={nav.opened} collapsed={collapsed} />
      </div>
      {scope && !collapsed ? <div className="shrink-0 px-2 pt-2">{scope}</div> : null}
      <nav
        ref={navRef}
        className="flex-1 space-y-px overflow-x-hidden overflow-y-auto px-2 pt-2 pb-2"
      >
        {nav.items.map((item) => (
          <Row
            key={item.to}
            item={item}
            me={me}
            pathname={pathname}
            cards={cards}
            collapsed={collapsed}
            openState={opened[item.to]}
            onOpenChange={(open) => setOpen(item.to, open)}
          />
        ))}
      </nav>

      {collapsed || !card || inSettings ? null : (
        <div className="px-3 pb-3">
          <div className="rounded-lg border border-border bg-gradient-to-br from-accent/12 to-chart-2/12 p-3">
            <p className="text-body font-medium">{card.title}</p>
            <Link
              to={card.to}
              className="mt-2 inline-flex text-label font-medium text-accent hover:underline"
            >
              {card.action} &rarr;
            </Link>
          </div>
        </div>
      )}

      <div className="space-y-0.5 border-t border-border/70 p-2">
        <Appearance collapsed={collapsed} />
        <UserMenu me={me} account={nav.account} onSignOut={onSignOut} compact={collapsed} />
      </div>
    </aside>
  );
}
