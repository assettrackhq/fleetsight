import { cn } from '@/lib/cn';
import { Skeleton } from '../feedback';
import { type Column, flatLine, HIDE } from './cell';

/** Loading keeps the header and draws rows the height of real ones, so nothing jumps. */
export function LoadingRows<T>({
  columns,
  pad,
  flat,
  rowsPerSkeleton,
  selectable,
  chevron,
  chooser,
}: {
  columns: Column<T>[];
  pad: string;
  flat: boolean;
  rowsPerSkeleton: number;
  selectable: boolean;
  chevron: boolean;
  chooser: boolean;
}) {
  return (
    <>
      {Array.from({ length: rowsPerSkeleton }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
        <tr key={i} className={cn('h-row', !flat && 'border-border/60 border-b last:border-b-0')}>
          {columns.map((c, j) => (
            <td
              key={c.key}
              className={cn(
                pad,
                c.hide && HIDE[c.hide],
                flat &&
                  i < rowsPerSkeleton - 1 &&
                  flatLine(
                    j === 0 && !selectable,
                    j === columns.length - 1 && !chevron && !chooser,
                  ),
              )}
            >
              <Skeleton className="h-3.5 w-full max-w-32" />
            </td>
          ))}
          {chevron ? <td className="w-8 py-0.5" /> : null}
          {chooser ? <td /> : null}
        </tr>
      ))}
    </>
  );
}
