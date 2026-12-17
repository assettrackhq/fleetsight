// A page of settings read top to bottom: one centred column of sections, so a value sits next to
// its label at any width, and from three sections an outline on the right that marks where you are.

import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import { RowSection } from '@/components/ui/setting-rows';
import { cn } from '@/lib/cn';

export interface FormSection {
  id: string;
  title: string;
  action?: ReactNode;
  body: ReactNode;
}

/** Below this many sections the whole page is in view, so an outline would only repeat it. */
const OUTLINE_FROM = 3;
/** A section is current once its top has passed this far below the top of the box that scrolls. */
const READ_LINE = 120;

export function FormPage({ sections }: { sections: FormSection[] }): ReactElement {
  const outline = sections.length >= OUTLINE_FROM;
  const root = useRef<HTMLDivElement>(null);
  const current = useCurrent(sections, outline, root);
  return (
    // The side columns share what is left, so the column is centred; the right one keeps room for
    // the outline, and on a tight screen the column gives way to the left instead of covering it.
    <div
      ref={root}
      className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,720px)_minmax(10rem,1fr)] lg:gap-6"
    >
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3 lg:col-start-2">
        {sections.map((s) => (
          <div key={s.id} id={s.id} className="scroll-mt-3">
            <RowSection title={s.title} action={s.action}>
              {s.body}
            </RowSection>
          </div>
        ))}
      </div>
      {outline ? (
        <nav className="sticky top-0 hidden self-start lg:block">
          <div className="grid w-40 gap-px">
            {sections.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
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

/** The section being read: the last one whose top has passed the read line, the first until then. */
function useCurrent(
  sections: FormSection[],
  track: boolean,
  root: RefObject<HTMLDivElement | null>,
) {
  const [current, setCurrent] = useState(sections[0]?.id);
  const ids = sections.map((s) => s.id).join(' ');
  useEffect(() => {
    const list = ids.split(' ');
    // A link such as /account#appearance lands before the sections exist, so the browser never scrolls.
    const asked = window.location.hash.slice(1);
    if (list.includes(asked)) document.getElementById(asked)?.scrollIntoView();
    if (!track) return;
    function onScroll(e: Event) {
      const box = e.target instanceof Element ? e.target : document.documentElement;
      // A menu's list scrolling inside the page is not the page scrolling.
      if (!root.current || !box.contains(root.current)) return;
      // At the bottom the last sections can never reach the line, so the last one is current.
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) return setCurrent(list.at(-1));
      const top =
        (box === document.documentElement ? 0 : box.getBoundingClientRect().top) + READ_LINE;
      const passed = list.filter((id) => {
        const el = document.getElementById(id);
        return el && el.getBoundingClientRect().top <= top;
      });
      setCurrent(passed.at(-1) ?? list[0]);
    }
    // The page scrolls inside its sheet, not the window; capture hears that scroll from here.
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, [ids, track, root]);
  return current;
}
