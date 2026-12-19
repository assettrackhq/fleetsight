// What a host such as the Settings modal tells the content it frames: fill its width instead of
// narrowing to a reading column, know its heading so a first card does not repeat it, and stay
// flat, with no cards, the way a settings window reads.

import { createContext, type ReactNode, useContext } from 'react';
import { cn } from '@/lib/cn';

/** True inside a host that already pads and frames the content. */
export const FillHost = createContext(false);

/** The heading the host draws over its content, or null outside such a host. */
export const HostHeading = createContext<string | null>(null);

/** True inside a host that draws groups plain rather than as cards. */
export const FlatHost = createContext(false);

/** A page's reading column: capped and centred on its own, full width inside a filling host. */
export function ContentColumn({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const fill = useContext(FillHost);
  const flat = useContext(FlatHost);
  return (
    <div
      className={cn(
        'flex w-full flex-col',
        flat ? 'gap-4 [&>section+section]:mt-4' : 'gap-3',
        fill ? null : 'mx-auto max-w-[720px]',
        className,
      )}
    >
      {children}
    </div>
  );
}
