import { type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react';
import { m } from '@/paraglide/messages.js';
import { ErrorBoundary } from './boundary';
import { RetryProblem } from './notice';

type Download<P> = { current: ComponentType<P> };

/**
 * A component that is its own download, for `LazyPart` to draw. `lazy` remembers a rejected import
 * for good, so a failure puts a fresh one in its place for the retry and for the next mount.
 */
export function download<P extends object>(load: () => Promise<ComponentType<P>>): Download<P> {
  const fresh = (): ComponentType<P> =>
    lazy(async () => {
      try {
        return { default: await load() };
      } catch (error) {
        part.current = fresh();
        throw error;
      }
    });
  const part: Download<P> = { current: fresh() };
  return part;
}

/** Draws a downloaded part of a page. A failed download is said here alone, with a retry. */
export function LazyPart<P extends object>({
  part,
  props,
  fallback,
}: {
  part: Download<P>;
  props: P;
  fallback: ReactNode;
}) {
  const [Part, setPart] = useState(() => part.current);
  return (
    <ErrorBoundary
      resetKey=""
      failed={(clear) => (
        <RetryProblem
          error={m.common_error_part()}
          onRetry={() => {
            setPart(() => part.current);
            clear();
          }}
        />
      )}
    >
      <Suspense fallback={fallback}>
        <Part {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
