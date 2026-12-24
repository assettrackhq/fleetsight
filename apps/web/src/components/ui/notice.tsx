import { type ReactNode, useEffect, useRef, useState } from 'react';
import { say, useReceipt } from '@/api';
import { Check, CircleX, Loader2, RotateCcw } from '@/components/icons';
import { SECOND_MS } from '@/domain/time';
import { cn } from '@/lib/cn';
import { keysFree } from '@/lib/keys';
import { m } from '@/paraglide/messages.js';
import { Button } from './button';
import { Progress } from './feedback';

// The one way a screen reports a failure: the same red line everywhere, or nothing at all.
export function Problem({ error, action }: { error: string | null; action?: ReactNode }) {
  if (!error) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-body text-danger">
      <span>{error}</span>
      {action}
    </div>
  );
}

/** A failed load inside a card, a lane or a widget: the red line and, where it can, a retry.
 *  A page that could not load at all takes `FailedState` instead. */
export function RetryProblem({
  error,
  onRetry,
  className = 'space-y-2 p-3',
}: {
  error: string | null;
  onRetry?: () => void;
  className?: string;
}) {
  if (!error) return null;
  return (
    <div className={className}>
      <Problem error={error} />
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {m.common_button_try_again()}
        </Button>
      ) : null}
    </div>
  );
}

/// How long a receipt stays up: long enough to read one line, short enough not to cover work.
const RECEIPT_MS = 3 * SECOND_MS;
/// How long Undo is offered: time to notice the wrong click and reach for it.
const UNDO_MS = 6 * SECOND_MS;

/** Runs the undo the bubble offers and says so in its place. */
function undoNow(undo: () => void) {
  undo();
  say(m.common_receipt_undone());
}

/**
 * The one bubble a write's receipt shows in, bottom centre, clear of the map's own corner controls
 * and above a table's selection bar when one is up.
 * Under the pointer it waits; with Undo it counts down and answers ⌘Z outside a text field.
 */
export function Receipt() {
  const said = useReceipt();
  const [held, setHeld] = useState(false);
  const [left, setLeft] = useState(0);
  const remaining = useRef(0);
  const last = useRef(0);
  const seen = useRef<number | null>(null);
  const running = said?.part !== undefined;
  const bubbleKey = said ? said.n - said.times : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new sentence starts unheld; a repeat keeps its bubble
  useEffect(() => setHeld(false), [bubbleKey]);
  useEffect(() => {
    if (!said || running) {
      seen.current = null;
      return;
    }
    if (seen.current !== said.n) {
      seen.current = said.n;
      remaining.current = said.undo || said.failed ? UNDO_MS : RECEIPT_MS;
      setLeft(remaining.current);
    }
    if (held) return;
    last.current = Date.now();
    const tick = () => {
      const now = Date.now();
      remaining.current -= now - last.current;
      last.current = now;
      if (remaining.current <= 0) say(null);
      else setLeft(remaining.current);
    };
    const timer = setInterval(tick, 250);
    return () => {
      clearInterval(timer);
      remaining.current -= Date.now() - last.current;
    };
  }, [said, running, held]);
  useEffect(() => {
    const undo = said?.undo;
    if (!undo) return;
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      if (!keysFree(e)) return;
      e.preventDefault();
      undoNow(undo);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [said]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center transition-[bottom] duration-200 ease-out [body:has([data-selection-bar])_&]:bottom-16"
    >
      {said ? (
        <div
          // A repeat keeps the bubble in place and counts; only a new sentence enters again.
          key={said.n - said.times}
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          className="enters pointer-events-auto flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-lg border border-border bg-card py-1.5 pr-1.5 pl-3 text-body shadow-pop"
        >
          {running ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
          ) : said.failed ? (
            <CircleX className="size-3.5 shrink-0 text-danger" />
          ) : (
            <Check className="size-3.5 shrink-0 text-success" />
          )}
          <span className={cn('min-w-0 py-0.5 pr-1.5', !said.failed && 'truncate')}>
            {said.text}
          </span>
          {said.times > 1 ? (
            <span className="tabular-nums rounded-md bg-muted px-1.5 text-caption text-muted-foreground">
              {m.common_text_times({ count: said.times })}
            </span>
          ) : null}
          {typeof said.part === 'number' ? (
            <Progress value={said.part} className="mr-1.5 w-24" />
          ) : null}
          {said.undo ? (
            <UndoButton undo={said.undo} seconds={Math.ceil(left / SECOND_MS)} held={held} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function UndoButton({ undo, seconds, held }: { undo: () => void; seconds: number; held: boolean }) {
  return (
    <button
      type="button"
      onClick={() => undoNow(undo)}
      title={m.common_tip_undo_shortcut()}
      className="flex h-6 items-center gap-1.5 rounded-md px-2 font-medium text-accent hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <RotateCcw className="size-3.5" />
      {m.common_button_undo()}
      {held ? null : (
        <span aria-hidden="true" className="tabular-nums w-3 text-caption text-muted-foreground">
          {seconds}
        </span>
      )}
    </button>
  );
}
