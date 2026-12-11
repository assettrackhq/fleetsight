// Loading, empty and progress states — every list and card uses these instead of ad-hoc markup.
import type { ReactNode } from 'react';
import { Inbox, TriangleExclamationPoint } from '@/components/icons';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Button } from './button';

/** A placeholder that shows only once a load has taken long enough to notice; see `.skeleton`. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton rounded-md bg-muted', className)} />;
}

/** A placeholder as tall as a two-line row of a pane's list, spaced as the rows are. */
export const ROW_SKELETON = 'mx-4 my-2 h-11';

/** `n` placeholders of the same shape — what a list shows while its first load is in flight. */
export function Skeletons({ n, className }: { n: number; className?: string }) {
  return Array.from({ length: n }, (_, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: placeholders are interchangeable and have no identity
    <Skeleton key={i} className={className} />
  ));
}

/**
 * What a place shows when it has nothing to show: always the same tile, title, line and actions,
 * so an empty table, pane and screen read as one console. `framed` draws its own surface, for a
 * state that stands on the page rather than inside a card or a pane that already has one.
 */
export function EmptyState({
  icon,
  title,
  text,
  action,
  framed = false,
  className,
}: {
  icon?: ReactNode;
  title: string;
  /** Why it is empty or what fills it: the line that turns "nothing" into a next step. */
  text?: string;
  /** One or two buttons; the first is the way out the text points to. */
  action?: ReactNode;
  framed?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center px-6 text-center animate-[fade-in_160ms_var(--ease-out)]',
        framed
          ? 'rounded-lg border border-dashed border-border bg-card py-16 shadow-card'
          : 'py-10',
        className,
      )}
    >
      <div className="mb-3 grid size-10 place-items-center rounded-lg bg-subtle text-muted-foreground ring-1 ring-border [&_svg]:size-5">
        {icon ?? <Inbox />}
      </div>
      <p className="text-field leading-5 font-medium">{title}</p>
      {text ? (
        <p className="mt-1 max-w-sm text-label leading-4 text-balance text-muted-foreground">
          {text}
        </p>
      ) : null}
      {action ? (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>
      ) : null}
    </div>
  );
}

/** A place that failed to load or draw: what went wrong and the one way to ask again. */
export function FailedState({
  title,
  error,
  onRetry,
  framed = false,
}: {
  title: string;
  error: string | null;
  onRetry: () => void;
  framed?: boolean;
}) {
  return (
    <EmptyState
      framed={framed}
      icon={<TriangleExclamationPoint />}
      title={title}
      text={error ?? undefined}
      action={<Button onClick={onRetry}>{m.common_button_try_again()}</Button>}
      className="min-h-[50dvh]"
    />
  );
}

export function Progress({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}>
      <div
        className="h-full rounded-full bg-accent transition-[width] duration-500"
        style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }}
      />
    </div>
  );
}
