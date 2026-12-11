// The application frame: the sidebar on the left (brand, search, links, account), the screen
// beside it. On phones the sidebar is an overlay drawer opened from a slim bar, a first-class case
// for the yard. What the links, the search and the tab title say comes in `nav`.

import { type ReactNode, Suspense, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { BoardCounts, Me } from '@/api';
import type { Hit, NavItem } from '@/app/nav';
import { cn } from '@/lib/cn';
import { readLocal, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { ActingBanner } from './ActingBanner';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export interface FrameNav {
  /** The sidebar's rows, in order. */
  items: NavItem[];
  /** Reached from the account menu; the sidebar lists it only while one of its pages is open. */
  settings?: NavItem;
  /** What ⌘K offers for a query. A hook: the open palette calls it on every render. */
  useHits: (query: string, me: Me) => Hit[];
  /** Told of every row the palette opens, for an app that keeps the places opened lately. */
  opened?: (hit: Hit) => void;
  /** The name of the screen a path is on, for the tab's title. */
  screenName: (pathname: string) => string | undefined;
}

/** The one sentence the sidebar shows above the account when something needs a person. */
export interface SidebarCard {
  title: string;
  action: string;
  to: string;
}

const KEY = 'fleetsight-nav';

export function Frame({
  me,
  nav,
  installName,
  tab,
  cards = null,
  card = null,
  scope,
  onSignOut,
  onExitActing,
  children,
}: {
  me: Me;
  nav: FrameNav;
  installName: string;
  /** What the browser tab says after the screen's name. */
  tab: string;
  /** The open-card counts a row with `badge: 'cards'` shows. */
  cards?: BoardCounts | null;
  card?: SidebarCard | null;
  /** Drawn under the search: what the links act on, such as which organisation. */
  scope?: ReactNode;
  onSignOut: () => void;
  onExitActing: () => void;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(
    () => readLocal<'open' | 'rail'>(KEY, 'open') === 'rail',
  );
  const [drawer, setDrawer] = useState(false);
  const { pathname } = useLocation();
  const { screenName } = nav;

  useEffect(() => writeLocal(KEY, collapsed ? 'rail' : 'open'), [collapsed]);
  useEffect(() => {
    const screen = screenName(pathname);
    document.title = screen ? `${screen} · ${tab}` : tab;
  }, [pathname, tab, screenName]);
  // Navigating anywhere shuts the drawer: the path is the trigger, which is why it is listed
  // although the body never reads it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger
  useEffect(() => setDrawer(false), [pathname]);

  const side = { me, nav, cards, card, installName, scope, onSignOut };
  return (
    <div className="flex h-full flex-col overflow-hidden bg-card">
      {me.actingFor ? (
        <ActingBanner name={me.name} acting={me.actingFor} onExit={onExitActing} />
      ) : null}
      <TopBar installName={installName} onMenu={() => setDrawer(true)} />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="hidden lg:block">
          <Sidebar {...side} collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />
        </div>

        {/* Kept mounted so both directions animate; inert keeps the hidden links out of the tab order. */}
        <div
          inert={!drawer}
          className={cn(
            'fixed inset-0 z-50 transition-opacity duration-200 lg:hidden',
            drawer ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
        >
          <button
            type="button"
            aria-label={m.shell_tip_close_menu()}
            className="absolute inset-0 bg-overlay"
            onClick={() => setDrawer(false)}
          />
          <div
            className={cn(
              'absolute inset-y-0 left-0 shadow-pop transition-transform duration-200 ease-out',
              drawer ? 'translate-x-0' : '-translate-x-full',
            )}
          >
            <Sidebar {...side} onToggle={() => setDrawer(false)} />
          </div>
        </div>

        {/* White like the sidebar: each screen puts its title here and its content on a grey
            rounded sheet below, so the white cards on it stand out. */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-card">
          {/* A link holds the old screen while the next one's chunk arrives, so this is the
              backstop for the ways in that no link serves: a typed address, a reload, the back
              button. The key remounts the screen, which same-component routes — one unit after
              another — need, or the second would open showing the first one's state. */}
          <Suspense fallback={<div className="flex-1" />}>
            {/* Never scrolls itself: each screen's sheet scrolls inside it. */}
            <div
              key={pathname}
              className="screen-swap flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              {children}
            </div>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
