// The application frame: the sidebar on the left (brand, search, links, person's menu), the
// screen beside it. On phones the sidebar is an overlay drawer opened from a slim bar, a first-class
// case for the yard. What the links, the search and the tab title say comes in `nav`.

import { type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { BoardCounts, Me } from '@/api';
import type { Hit, NavItem } from '@/app/nav';
import { useGo } from '@/components/nav';
import { cn } from '@/lib/cn';
import { keysFree, overlayOpen, settingsShortcut } from '@/lib/keys';
import { contentPathOf, isSettingsPath } from '@/lib/location';
import { readLocal, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { ActingBanner } from './ActingBanner';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { TownsCredit } from './TownsCredit';

export interface FrameNav {
  /** The sidebar's rows, in order. */
  items: NavItem[];
  /** The Settings modal's address, where the app has settings at all. */
  settings?: string;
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

const KEY = 'routly-nav';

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
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const location = useLocation();
  const { pathname, search } = location;
  const { screenName } = nav;
  const go = useGo();
  const settings = nav.settings;
  // The settings modal shares the screen area with the screen behind it: while it is open the key
  // stays the background's, so the screen behind is not remounted under the modal. A typed
  // Settings address draws over the home screen, so its key is that screen's.
  const contentPath = contentPathOf(location);

  useEffect(() => writeLocal(KEY, collapsed ? 'rail' : 'open'), [collapsed]);
  useEffect(() => {
    if (!settings || isSettingsPath(pathname)) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || !settingsShortcut(event) || !keysFree(event)) return;
      event.preventDefault();
      void go(settings);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, pathname, settings]);
  useEffect(() => {
    const screen = screenName(pathname);
    document.title = screen ? `${screen} · ${tab}` : tab;
    return () => {
      document.title = tab;
    };
  }, [pathname, tab, screenName]);
  // Navigating anywhere shuts the drawer, query included.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the location is the trigger
  useEffect(() => setDrawer(false), [pathname, search]);
  // The drawer is modal on a phone: focus enters and stays in it, Escape closes it, and the
  // control that opened it gets focus back.
  useEffect(() => {
    if (!drawer) return;
    const box = panel.current;
    if (!box) return;
    const items = () =>
      [
        ...(panel.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? []),
      ].filter((el) => el.checkVisibility() && !el.closest('[inert]'));
    items()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (overlayOpen()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setDrawer(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const list = items();
      const first = list[0];
      const last = list[list.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (!box.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (opener.current?.isConnected) opener.current.focus();
    };
  }, [drawer]);

  function openDrawer() {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDrawer(true);
  }

  const side = { me, nav, cards, card, installName, scope, onSignOut };
  return (
    <div className="flex h-full flex-col overflow-hidden bg-card">
      {me.actingFor ? (
        <ActingBanner name={me.name} acting={me.actingFor} onExit={onExitActing} />
      ) : null}
      <TopBar installName={installName} onMenu={openDrawer} />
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
            ref={panel}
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
              key={contentPath}
              className="screen-swap flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              {children}
            </div>
          </Suspense>
          <TownsCredit />
        </main>
      </div>
    </div>
  );
}
