// What a unit's General widgets show that no module of the map's card already does: a figure for
// the span.

import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/feedback';

/** One figure as a widget's whole body: the number large, what it counts under it. */
export function Stat({ value, hint }: { value: ReactNode | null; hint?: ReactNode }) {
  return (
    <div className="flex h-full flex-col justify-end gap-1.5">
      {value === null ? (
        <Skeleton className="h-7 w-24" />
      ) : (
        <span className="tabular-nums text-stat leading-none font-semibold">{value}</span>
      )}
      <span className="min-h-4 truncate text-label text-muted-foreground">{hint}</span>
    </div>
  );
}
