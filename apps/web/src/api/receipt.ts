// The one bubble the console answers in after a write: a line, a line with Undo, or a task that
// keeps the same bubble from its start to its end.

import { useSyncExternalStore } from 'react';

export type Receipt = {
  text: string;
  /** Grows with every new bubble, so the same sentence twice in a row shows twice. */
  n: number;
  /** How many times in a row this same sentence was said: one bubble counts up, none pile on. */
  times: number;
  /** Puts back what the write did; the bubble offers it until it goes. */
  undo?: () => void;
  /** A refusal nothing else on the screen can show. */
  failed?: boolean;
  /** A task still running: `null` for one that cannot say how far it is, else 0 to 1. */
  part?: number | null;
};

let receipt: Receipt | null = null;
/// Counts bubbles across cleared receipts too, so a task compares this number to know whether the
/// bubble on screen is still its own.
let bubbles = 0;
const hearing = new Set<() => void>();

function show(next: Receipt | null) {
  receipt = next;
  for (const hear of hearing) hear();
}

export function say(text: string | null, options: { undo?: () => void; failed?: boolean } = {}) {
  if (!text) return show(null);
  // The same plain line again while it is up counts up; a bubble with Undo is always its own.
  const again =
    receipt &&
    receipt.text === text &&
    receipt.failed === options.failed &&
    !receipt.undo &&
    !options.undo &&
    receipt.part === undefined;
  show({
    text,
    n: ++bubbles,
    times: again && receipt ? receipt.times + 1 : 1,
    ...(options.undo ? { undo: options.undo } : {}),
    ...(options.failed ? { failed: true } : {}),
  });
}

/**
 * One bubble for a task from its start to its end: `text` while it runs, with the share `step`
 * reports, then `done` (or nothing) once it has. A failure closes it; the screen says why.
 */
export async function sayWhile<T>(
  text: string,
  run: (step: (part: number) => void) => Promise<T>,
  done?: (answer: T) => string | null,
): Promise<T> {
  const n = ++bubbles;
  show({ text, n, times: 1, part: null });
  // A bubble said while the task runs takes the place, and the task leaves it alone.
  const mine = () => receipt?.n === n;
  try {
    const answer = await run((part) => {
      if (mine()) show({ text, n, times: 1, part: Math.min(1, Math.max(0, part)) });
    });
    if (mine()) say(done?.(answer) ?? null);
    return answer;
  } catch (failed) {
    if (mine()) show(null);
    throw failed;
  }
}

export const useReceipt = () =>
  useSyncExternalStore(
    (hear) => {
      hearing.add(hear);
      return () => hearing.delete(hear);
    },
    () => receipt,
    () => receipt,
  );
