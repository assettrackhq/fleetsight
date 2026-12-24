// A field that copies itself: a click or Enter puts the text on the clipboard, and the copy mark
// in it turns to a check for a moment. The mark is the whole feedback; a polite live region
// says Copied for a screen reader; a refused copy is a red line instead. What it shows may differ
// from what it copies, such as an address over its coordinates.

import { SECOND_MS } from '@routly/contract/plain';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { Check, Copy } from '@/components/icons';
import { Problem } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

const HOLD_MS = 2 * SECOND_MS;
const ERROR_HOLD_MS = 6 * SECOND_MS;

/**
 * Whether the last copy is still being shown, the copy itself, and what to say if the clipboard
 * refused it; a second copy restarts the hold.
 */
export function useCopy() {
  const [result, setResult] = useState<'copied' | 'refused' | null>(null);
  const timer = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);
  const show = (next: 'copied' | 'refused') => {
    if (!alive.current) return;
    setResult(next);
    window.clearTimeout(timer.current);
    const hold = next === 'copied' ? HOLD_MS : ERROR_HOLD_MS;
    timer.current = window.setTimeout(() => setResult(null), hold);
  };
  // A page served over plain http has no `clipboard` at all, which lands in the same catch.
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      show('copied');
    } catch {
      show('refused');
    }
  };
  const error = result === 'refused' ? m.common_error_copy() : null;
  return [result === 'copied', copy, error] as const;
}

/**
 * The copy glyph that becomes a check, for a `group/copy` host that sets `data-copied`. The two
 * share one cell and cross-fade with a scale while the check draws itself; still motion makes it a
 * plain swap. Neither plays on hover: the copy glyph's hover pose folds it into one square.
 */
export function CopyMark({ copied, className }: { copied: boolean; className?: string }) {
  return (
    <>
      <span aria-hidden="true" className={cn('grid size-3 shrink-0', className)}>
        <Copy
          play={false}
          className="col-start-1 row-start-1 size-full transition duration-200 group-data-copied/copy:scale-50 group-data-copied/copy:opacity-0"
        />
        <Check
          play={copied}
          className="col-start-1 row-start-1 size-full scale-50 text-success opacity-0 transition duration-200 group-data-copied/copy:scale-100 group-data-copied/copy:opacity-100"
        />
      </span>
      <span aria-live="polite" className="sr-only">
        {copied ? m.common_receipt_copied() : ''}
      </span>
    </>
  );
}

const Copied = createContext(false);

/**
 * A field that copies itself as a whole: a click anywhere on it, or Enter, puts `text` on the
 * clipboard. A clear button lies over the field, so the field keeps its own markup (a `dl`, a row
 * of a list) and its own layout; put a `CopyHint` where the mark should show.
 */
export function CopyField({
  text,
  as: Host = 'div',
  className,
  title,
  children,
}: {
  text: string;
  as?: 'div' | 'dl';
  className?: string;
  /** A hover over the whole field, for a field whose name is only a glyph. */
  title?: string;
  children: ReactNode;
}) {
  const [copied, copy, error] = useCopy();
  return (
    <Host
      title={title}
      data-copy
      data-copied={copied || undefined}
      className={cn('group/copy relative', className, error && 'flex-wrap')}
    >
      <Copied.Provider value={copied}>{children}</Copied.Provider>
      <button
        type="button"
        aria-label={m.common_button_copy()}
        onClick={() => void copy(text)}
        className="absolute inset-0 rounded-[inherit] transition-colors hover:bg-foreground/[0.05] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      ></button>
      {error ? (
        <div className="basis-full">
          <Problem error={error} />
        </div>
      ) : null}
    </Host>
  );
}

/** The copy mark of the `CopyField` around it, shown on hover, on focus and while copied. */
export function CopyHint({ className }: { className?: string }) {
  const copied = useContext(Copied);
  return (
    <span
      className={cn(
        'pointer-events-none flex text-muted-foreground opacity-0 transition-opacity group-hover/copy:opacity-100 group-has-[button:focus-visible]/copy:opacity-100 group-data-copied/copy:opacity-100',
        className,
      )}
    >
      <CopyMark copied={copied} />
    </span>
  );
}
