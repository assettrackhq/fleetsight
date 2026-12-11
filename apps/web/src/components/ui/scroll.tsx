// A box that scrolls down without moving what is in it: its gutter is kept, and the content
// reaches under the bar (`--scrollbar`, measured once in main.tsx), so rows keep their own
// padding on both sides and the bar sits over the right one.
import type { ReactNode, Ref } from 'react';
import { cn } from '@/lib/cn';

export function ScrollArea({
  className,
  children,
  ref,
}: {
  className?: string;
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      className={cn(
        'min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-gutter:stable]',
        className,
      )}
    >
      <div className="mr-[calc(var(--scrollbar,0px)*-1)]">{children}</div>
    </div>
  );
}
