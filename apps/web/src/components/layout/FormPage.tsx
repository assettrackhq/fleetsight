// A page of settings read top to bottom: one centred column of sections, so a value sits next to
// its label at any width, and from three sections an outline on the right that marks where you are.

import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'react-router-dom';
import { useGo } from '@/components/nav';
import { RowSection } from '@/components/ui/setting-rows';
import { cn } from '@/lib/cn';
import { ContentColumn, FillHost, FlatHost } from './ContentContext';

export interface FormSection {
  id: string;
  title: string;
  action?: ReactNode;
  body: ReactNode;
}

/** Below this many sections the whole page is in view, so an outline would only repeat it. */
const OUTLINE_FROM = 3;

export function FormPage({ sections }: { sections: FormSection[] }): ReactElement {
  const fill = useContext(FillHost);
  const flat = useContext(FlatHost);
  const outline = !fill && sections.length >= OUTLINE_FROM;
  const root = useRef<HTMLDivElement>(null);
  const { current, hold } = useCurrent(sections, outline, root);
  return (
    // The side columns share what is left, so the column is centred; the right one keeps room for
    // the outline, and on a tight screen the column gives way to the left instead of covering it.
    // Without an outline there is no right column, so the column is centred on its own.
    <div
      ref={root}
      className={cn(
        outline &&
          'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,720px)_minmax(12rem,1fr)] lg:gap-6',
      )}
    >
      <ContentColumn className={cn(outline && 'lg:col-start-2')}>
        {sections.map((s) => (
          <div
            key={s.id}
            id={s.id}
            className={cn('scroll-mt-3', flat && '[&:not(:first-child)]:mt-4')}
          >
            <RowSection title={s.title} action={s.action}>
              {s.body}
            </RowSection>
          </div>
        ))}
      </ContentColumn>
      {outline ? (
        <nav className="sticky top-0 hidden self-start lg:block">
          <div className="grid w-48 gap-px">
            {sections.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  hold(s.id);
                }}
                aria-current={s.id === current ? 'true' : undefined}
                className={cn(
                  'flex h-row items-center truncate rounded-md px-2 text-body transition-colors',
                  s.id === current
                    ? 'bg-border/80 font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-border/50',
                )}
              >
                {s.title}
              </a>
            ))}
          </div>
        </nav>
      ) : null}
    </div>
  );
}

/**
 * The section being read, from where each one sits: the one across the line, else, of those on
 * screen between the line and the end of the box, the one whose top is nearest the line.
 */
export function nearest(
  sections: { id: string; top: number; bottom: number }[],
  line: number,
  end: number,
): string | undefined {
  const across = sections.find((s) => s.top <= line && s.bottom > line);
  if (across) return across.id;
  let near: string | undefined;
  let gap = Number.POSITIVE_INFINITY;
  for (const s of sections) {
    if (s.bottom <= line || s.top >= end) continue;
    const off = Math.abs(s.top - line);
    if (off < gap) [near, gap] = [s.id, off];
  }
  return near;
}

/**
 * Brings a section to the top of the box that scrolls it. By hand, not scrollIntoView or the
 * browser's own anchor jump, which also scroll every box above it and pushed the whole console up.
 */
/** The section a hash names; a malformed escape names none rather than throwing in render. */
function sectionOf(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return '';
  }
}

function reveal(id: string) {
  const el = document.getElementById(id);
  let box = el?.parentElement;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  if (!el || !box) return;
  const margin = Number.parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - margin;
}

/** What a person does to move the page themselves: any of these ends a hold. */
const OWN_MOVES = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;

/**
 * The section being read: the one whose top is nearest the top of the box that scrolls, of those
 * still in view; the last one at the bottom of the page.
 * A section asked for by the address or by a click in the outline is held as current, and kept in
 * view while the sections above it load and grow, until the person scrolls or clicks themselves.
 */
function useCurrent(
  sections: FormSection[],
  track: boolean,
  root: RefObject<HTMLDivElement | null>,
) {
  const ids = sections.map((s) => s.id).join(' ');
  const { hash } = useLocation();
  const asked = sectionOf(hash);
  const [current, setCurrent] = useState(() =>
    ids.split(' ').includes(asked) ? asked : sections[0]?.id,
  );
  const go = useGo();
  const held = useRef<string | null>(null);
  const hold = (id: string) => {
    held.current = id;
    setCurrent(id);
    reveal(id);
    void go({ hash: id });
  };

  useEffect(() => {
    const release = () => {
      held.current = null;
    };
    for (const move of OWN_MOVES) document.addEventListener(move, release, { capture: true });
    return () => {
      for (const move of OWN_MOVES) document.removeEventListener(move, release, { capture: true });
    };
  }, []);

  // A link such as /account#appearance lands before the sections have loaded, so the browser
  // finds nothing to scroll to; and sections above it that load later push it down again.
  useEffect(() => {
    if (!ids.split(' ').includes(asked)) return;
    held.current = asked;
    setCurrent(asked);
    const land = () => {
      if (held.current === asked) reveal(asked);
    };
    land();
    const grows = new ResizeObserver(land);
    if (root.current) grows.observe(root.current);
    return () => grows.disconnect();
  }, [asked, ids, root]);

  useEffect(() => {
    if (!track) return;
    const list = ids.split(' ');
    function onScroll(e: Event) {
      const box = e.target instanceof Element ? e.target : document.documentElement;
      // A menu's list scrolling inside the page is not the page scrolling.
      if (!root.current || !box.contains(root.current)) return;
      if (held.current) return setCurrent(held.current);
      // At the bottom the last sections can never reach the line, so the last one is current.
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) return setCurrent(list.at(-1));
      // The line a section lands on when it is brought to the top: what is read first.
      const line = box === document.documentElement ? 0 : box.getBoundingClientRect().top;
      const end =
        box === document.documentElement ? innerHeight : box.getBoundingClientRect().bottom;
      const rects = list.flatMap((id) => {
        const rect = document.getElementById(id)?.getBoundingClientRect();
        return rect ? [{ id, top: rect.top, bottom: rect.bottom }] : [];
      });
      setCurrent(nearest(rects, line, end) ?? list[0]);
    }
    // The page scrolls inside its sheet, not the window; capture hears that scroll from here.
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, [ids, track, root]);
  return { current, hold };
}
