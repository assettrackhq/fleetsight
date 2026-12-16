import { useEffect, useState } from 'react';
import { say, useReceipt } from '@/api';
import { Check, Loader2, RotateCcw } from '@/components/icons';
import { SECOND_MS } from '@/domain/time';
import { keysFree } from '@/lib/keys';
import { m } from '@/paraglide/messages.js';
import { Progress } from './feedback';

// The one way a screen reports a failure: the same red line everywhere, or nothing at all.
export function Problem({ error }: { error: string | null }) {
  if (!error) return null;
  return <p className="text-body text-danger">{error}</p>;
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
  const running = said?.part !== undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: each new bubble starts unheld
  useEffect(() => setHeld(false), [said?.n]);
  useEffect(() => {
    if (!said || running || held) return;
    const end = Date.now() + (said.undo ? UNDO_MS : RECEIPT_MS);
    setLeft(end - Date.now());
    const tick = setInterval(() => {
      const rest = end - Date.now();
      if (rest <= 0) say(null);
      else setLeft(rest);
    }, 250);
    return () => clearInterval(tick);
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
          ) : (
            <Check className="size-3.5 shrink-0 text-success" />
          )}
          <span className="min-w-0 truncate py-0.5 pr-1.5">{said.text}</span>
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
        <span className="tabular-nums w-3 text-caption text-muted-foreground">{seconds}</span>
      )}
    </button>
  );
}
