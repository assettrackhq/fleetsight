// Every move between screens. A link warms the next screen's chunk while the pointer is still on
// it, and the swap is drawn as one crossfade of the old screen into the new one with its data in,
// rather than a frame of nothing, then a skeleton, then the content.
//
// Screens import Link and NavLink from here, never from react-router-dom; nav.test.ts holds that.

import { type MouseEvent, startTransition, useCallback } from 'react';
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
  const here = useLocation().pathname;
  return useCallback(
    async (to: To, options?: NavigateOptions, href?: string) => {
      const path = pathOf(href ?? (typeof to === 'string' ? to : (to.pathname ?? '')));
      // A move that only rewrites the query string stays on the screen it is on: a filter does not
      // want the screen crossfaded out from under it, and nothing new has to be fetched to show it.
      const elsewhere = !!path && path !== here;
      const move = () => navigate(to, options);
      if (moving && elsewhere) {
        await first(warm(path));
        flushSync(move);
        return;
      }
      const ready =
        !elsewhere ||
        (await Promise.race([
          warm(path).then(() => true),
          new Promise<false>((done) => setTimeout(() => done(false), WAIT)),
        ]));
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
    [here, navigate],
  );
}

function useLinkBehaviour(to: To, target?: string, onClick?: LinkProps['onClick']) {
  const href = useHref(to);
  const go = useGo();
  const prepare = useCallback(() => void warm(pathOf(href)), [href]);
  const click = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      if (!ours(event, target)) return;
      event.preventDefault();
      void go(to, undefined, href);
    },
    [go, href, onClick, target, to],
  );
  return { onClick: click, onFocus: prepare, onMouseEnter: prepare, onTouchStart: prepare };
}

export function Link({ to, target, onClick, reloadDocument, ...rest }: LinkProps) {
  const behaviour = useLinkBehaviour(to, target, onClick);
  // A link that asks for a document load wants the browser's own navigation, not this one.
  if (reloadDocument)
    return <RouterLink to={to} target={target} onClick={onClick} reloadDocument {...rest} />;
  return <RouterLink to={to} target={target} {...rest} {...behaviour} />;
}

export function NavLink({ to, target, onClick, ...rest }: NavLinkProps) {
  const behaviour = useLinkBehaviour(to, target, onClick);
  return <RouterNavLink to={to} target={target} {...rest} {...behaviour} />;
}
