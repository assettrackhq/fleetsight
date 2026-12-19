// Every move between screens. A link warms the next screen's chunk while the pointer is still on
// it, and the swap is drawn as one crossfade of the old screen into the new one with its data in,
// rather than a frame of nothing, then a skeleton, then the content.
//
// Screens import Link and NavLink from here, never from react-router-dom; nav.test.ts holds that.

import {
  type FocusEvent,
  type MouseEvent,
  startTransition,
  type TouchEvent,
  useCallback,
} from 'react';
import { flushSync } from 'react-dom';
import {
  type LinkProps,
  type NavigateOptions,
  type NavLinkProps,
  Link as RouterLink,
  NavLink as RouterNavLink,
  type To,
  useHref,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { first, settled } from '@/api/client';
import { stillness } from '@/app/appearance';
import { warm } from '@/app/chunks';
import { keptState } from '@/lib/location';

/// How long a click waits for a chunk that is not in memory yet. Under it the old screen stays
/// whole and the new one arrives in its place; over it React holds the old screen itself, which
/// is still no blank frame, but the crossfade is given up.
const WAIT = 220;

/// How long the old screen stays up while the new one's first answers arrive. Under it the
/// crossfade lands on the finished screen; over it the new screen shows with its skeletons.
const LAND = 300;

const morphs = () => typeof document.startViewTransition === 'function' && !stillness();

/// Set while a crossfade waits for its new screen. A screen that sends the reader on as soon as it
/// mounts (/dashboards to the last board) moves inside that crossfade instead of starting a second
/// one, so the fade lands on where the reader ends up rather than on the stop between.
let moving = false;

/// Counts the moves off a screen, so one still waiting for its chunk gives way to a later one. A
/// query-string rewrite is not counted: a filter syncing the address must not swallow a click.
let turn = 0;

const pathOf = (href: string) => href.split(/[?#]/)[0] ?? href;

/** A click the browser itself should handle: another tab, another window, a download. */
function ours(event: MouseEvent<HTMLAnchorElement>, target?: string) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    (!target || target === '_self') &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/**
 * Moves to `to` once its screen is in memory. The old screen is on display the whole way: the
 * crossfade needs the new one to render inside `startViewTransition`, which is why the DOM is
 * written synchronously there and the callback then waits for the new screen's first answers, and
 * a transition is what holds the old screen when there is no crossfade.
 */
export function useGo() {
  const navigate = useNavigate();
  const location = useLocation();
  const here = location.pathname;
  return useCallback(
    async (to: To, options?: NavigateOptions, href?: string) => {
      const state = keptState(to, options?.state, location);
      const moveOptions = state === options?.state ? options : { ...options, state };
      const path = pathOf(href ?? (typeof to === 'string' ? to : (to.pathname ?? '')));
      // A move that only rewrites the query string stays on the screen it is on: a filter does not
      // want the screen crossfaded out from under it, and nothing new has to be fetched to show it.
      const elsewhere = !!path && path !== here;
      const move = () => navigate(to, moveOptions);
      if (elsewhere) turn += 1;
      const mine = turn;
      if (moving && elsewhere) {
        await first(warm(path));
        if (mine === turn) flushSync(move);
        return;
      }
      const ready =
        !elsewhere ||
        (await Promise.race([
          warm(path).then(() => true),
          new Promise<false>((done) => setTimeout(() => done(false), WAIT)),
        ]));
      if (elsewhere && mine !== turn) return;
      if (elsewhere && ready && morphs())
        document.startViewTransition(async () => {
          moving = true;
          try {
            flushSync(move);
            await settled(LAND);
          } finally {
            moving = false;
          }
        });
      else startTransition(move);
    },
    [here, location, navigate],
  );
}

function useLinkBehaviour({
  to,
  target,
  replace,
  state,
  relative,
  preventScrollReset,
  onClick,
  onFocus,
  onMouseEnter,
  onTouchStart,
}: Omit<LinkProps | NavLinkProps, 'children' | 'className' | 'style'>) {
  const href = useHref(to, { relative });
  const here = useHref(useLocation());
  const go = useGo();
  const prepare = () => void warm(pathOf(href));
  return {
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      if (!ours(event, target)) return;
      event.preventDefault();
      // As the router's own link does: a link to the page already open adds no history entry.
      const options = { replace: replace ?? href === here, state, relative, preventScrollReset };
      void go(to, options, href);
    },
    onFocus: (event: FocusEvent<HTMLAnchorElement>) => {
      onFocus?.(event);
      prepare();
    },
    onMouseEnter: (event: MouseEvent<HTMLAnchorElement>) => {
      onMouseEnter?.(event);
      prepare();
    },
    onTouchStart: (event: TouchEvent<HTMLAnchorElement>) => {
      onTouchStart?.(event);
      prepare();
    },
  };
}

/** A move inside an overlay, or leaving one: it warms no chunk and starts no crossfade. */
export function useMove() {
  const navigate = useNavigate();
  return useCallback(
    (to: To | number, options?: NavigateOptions) => {
      if (typeof to === 'number') navigate(to);
      else navigate(to, options);
    },
    [navigate],
  );
}

export function Link(props: LinkProps) {
  const behaviour = useLinkBehaviour(props);
  // A link that asks for a document load wants the browser's own navigation, not this one.
  if (props.reloadDocument) return <RouterLink {...props} />;
  return <RouterLink {...props} {...behaviour} />;
}

export function NavLink(props: NavLinkProps) {
  const behaviour = useLinkBehaviour(props);
  return <RouterNavLink {...props} {...behaviour} />;
}
