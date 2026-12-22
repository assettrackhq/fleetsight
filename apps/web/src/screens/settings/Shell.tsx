// The Settings modal: a centred dialog over the screen, its left list of sections and the section's
// content on the right. The section screens read `me` off the outlet context, and the content is a
// sheet host (data-sheet, a slot and a measured height) so their split panes size and grow inside it.

import {
  Fragment,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Navigate, Outlet, useLocation, useOutletContext } from 'react-router-dom';
import { can } from '@/access';
import type { Me } from '@/api';
import { settingsListFor, settingsSectionOf } from '@/app/nav';
import { FillHost, FlatHost, HostHeading } from '@/components/layout/ContentContext';
import { SheetSlot } from '@/components/layout/Page';
import { useMove } from '@/components/nav';
import { Badge } from '@/components/ui/badge';
import { ErrorBoundary } from '@/components/ui/boundary';
import { CloseButton } from '@/components/ui/button';
import { SearchField } from '@/components/ui/field';
import { Layer } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

// Wide enough for the two columns, short enough to leave the console visible.
const DIALOG_HEIGHT = 'h-[min(720px,92dvh)]';
const DIALOG_WIDTH = 'w-[min(1040px,94vw)]';

export interface SettingsContext {
  me: Me;
}

export function useMe(): Me {
  return useOutletContext<SettingsContext>().me;
}

export function SettingsModal({
  me,
  phone,
  onClose,
}: {
  me: Me;
  phone: boolean;
  onClose: () => void;
}) {
  const location = useLocation();
  const section = settingsSectionOf(location.pathname);
  // A row the role may not open is hidden from the list; a typed address lands on Account.
  if (section.may && !can(me, section.may)) {
    return <Navigate to="/settings/account" state={location.state} replace />;
  }
  return (
    <Dialog me={me} phone={phone} current={section.to} heading={section.label} onClose={onClose}>
      <ErrorBoundary resetKey={location.pathname}>
        <Outlet context={{ me } satisfies SettingsContext} />
      </ErrorBoundary>
    </Dialog>
  );
}

/** The bare modal address, where a phone shows the section list alone. */
const atSettingsRoot = (pathname: string) =>
  pathname.replace(/\/+$/, '').toLowerCase() === '/settings';

/** The "Soon" badge on a section that has no screen yet. */
function Soon() {
  return <Badge>{m.settings_badge_soon()}</Badge>;
}

function Dialog({
  me,
  phone,
  current,
  heading,
  onClose,
  children,
}: {
  me: Me;
  phone: boolean;
  current: string;
  heading: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [node, setNode] = useState<HTMLDialogElement | null>(null);
  const [query, setQuery] = useState('');
  const location = useLocation();
  const move = useMove();
  const titleId = useId();
  const searchId = useId();

  useEffect(() => {
    if (!node || node.open) return;
    node.showModal();
    const asked = [...node.querySelectorAll<HTMLElement>('[data-autofocus]')].find(
      (el) => el.id !== searchId,
    );
    (asked ?? document.getElementById(searchId))?.focus();
  }, [node, searchId]);

  // Sections replace one another in history, so the back button leaves the modal, not the sections.
  const go = (to: string) => move(to, { replace: true, state: location.state });
  const rows = settingsListFor(me, query);
  const root = atSettingsRoot(location.pathname);
  const showNav = !phone || root;
  const showContent = !phone || !root;
  // A phone at the bare address shows the list alone, so no row is the one that is open.
  const selected = phone && root ? null : current;

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it through onCancel below
    <dialog
      ref={setNode}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        // React carries a nested dialog's cancel up its tree: Escape closes the top dialog only.
        if (e.target === e.currentTarget) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cn(
        'fixed inset-0 m-auto flex max-w-none flex-col overflow-hidden rounded-xl border border-border bg-card p-0 text-foreground shadow-pop max-lg:h-dvh max-lg:max-h-none max-lg:w-full max-lg:rounded-none max-lg:border-0',
        DIALOG_HEIGHT,
        DIALOG_WIDTH,
      )}
    >
      <Layer.Provider value={node}>
        <header className="flex h-head shrink-0 items-center gap-2 border-b border-border pr-2 pl-4 pointer-coarse:h-12">
          <h2 id={titleId} className="flex-1 text-heading font-semibold">
            {m.common_term_settings()}
          </h2>
          <CloseButton onClose={onClose} className="focus-visible:-outline-offset-2" />
        </header>
        <div className="flex min-h-0 flex-1">
          {showNav ? (
            <nav
              className={cn(
                'overflow-y-auto p-2',
                phone ? 'w-full' : 'w-57.5 shrink-0 border-r border-border',
              )}
            >
              <SearchField
                id={searchId}
                autoFocus
                aria-label={m.settings_field_search_settings()}
                placeholder={m.settings_field_search_settings()}
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
                className="mb-2"
              />
              {rows.map(({ section: s, divider }) => (
                <Fragment key={s.to}>
                  {divider ? <div className="my-2 h-px bg-border/60" /> : null}
                  <button
                    type="button"
                    disabled={s.disabled}
                    aria-current={s.to === selected ? 'true' : undefined}
                    onClick={() => go(s.to)}
                    className={cn(
                      'flex h-row w-full items-center rounded-md px-2 text-left text-body transition-colors',
                      s.disabled
                        ? 'cursor-default text-muted-foreground opacity-50'
                        : s.to === selected
                          ? 'bg-border/80 font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-border/50',
                    )}
                  >
                    <span className="flex-1 truncate">{s.label}</span>
                    {s.disabled ? <Soon /> : null}
                  </button>
                </Fragment>
              ))}
            </nav>
          ) : null}
          {showContent ? <SheetHost heading={heading}>{children}</SheetHost> : null}
        </div>
      </Layer.Provider>
    </dialog>
  );
}

/** The section's content area: a card sheet that scrolls, is a `data-sheet` for a pane grown full
 * screen, and sets `--sheet-height` so a pane beside a list stays inside it. Mirrors Page's sheet. */
function SheetHost({ heading, children }: { heading: string; children: ReactNode }) {
  const self = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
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
      data-sheet
      className="@container relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-none bg-card p-3 [scrollbar-gutter:stable] [&>*]:shrink-0"
    >
      <FillHost.Provider value>
        <FlatHost.Provider value>
          <HostHeading.Provider value={heading}>
            <SheetSlot.Provider value={slot}>{children}</SheetSlot.Provider>
          </HostHeading.Provider>
        </FlatHost.Provider>
      </FillHost.Provider>
      <div
        ref={setSlot}
        data-sheet
        className="pointer-events-none absolute inset-0 z-[41] overflow-hidden rounded-xl empty:hidden"
      />
    </div>
  );
}
