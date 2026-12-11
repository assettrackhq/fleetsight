// One section of the playback's pane: its heading folds it, its own buttons sit at the heading's
// right, and it is found folded or open as it was last left in this browser. Folded, what runs in
// it keeps running: the browser only stops drawing a shut section's content.

import { type ReactNode, useEffect, useRef } from 'react';
import { ChevronRight } from '@/components/icons';
import { readLocal, writeLocal } from '@/lib/persist';

export function Fold({
  name,
  title,
  actions,
  reveal,
  children,
}: {
  /** Opens the section whenever it changes to something: what was picked elsewhere is in it. */
  reveal?: string | null;
  /** The section's key in the browser's memory. */
  name: 'video' | 'gallery' | 'sensors';
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const key = `fs.playback.section.${name}`;
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (reveal && box.current) box.current.open = true;
  }, [reveal]);
  return (
    // The buttons sit beside the summary, not in it, where a click on one would fold the section.
    <section className="relative rounded-lg bg-card p-3">
      <details
        ref={box}
        open={readLocal(key, 'open') === 'open'}
        onToggle={(e) => writeLocal(key, e.currentTarget.open ? 'open' : 'shut')}
        className="group/fold"
      >
        <summary className="flex summary-reset items-center gap-1.5 pr-24 select-none">
          <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-open/fold:rotate-90" />
          <h3 className="text-body font-semibold">{title}</h3>
        </summary>
        <div className="space-y-2 pt-2">{children}</div>
      </details>
      {actions ? (
        <div className="absolute top-3 right-2 flex h-5 items-center gap-1">{actions}</div>
      ) : null}
    </section>
  );
}
