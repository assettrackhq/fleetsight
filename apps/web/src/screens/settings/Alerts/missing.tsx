// The muted line above the footer naming the first part a save is waiting for.

import type { ReactNode } from 'react';

export function MissingLine({ flat, children }: { flat: boolean; children?: ReactNode }) {
  if (!children) return null;
  return (
    <p
      className={
        flat
          ? 'sticky bottom-9 z-10 -mx-3 bg-card px-3 pt-1 pb-1.5 text-right text-label text-muted-foreground'
          : 'px-4 pb-2 text-right text-label text-muted-foreground'
      }
    >
      {children}
    </p>
  );
}
