// A sensor's formula as the person types it: the word at the caret suggests the parameters the
// camera has sent and the unit's other sensors as `$[Name]`, and a pick takes the word's place.

import * as Popover from '@radix-ui/react-popover';
import { useId, useRef, useState } from 'react';
import { Sigma } from '@/components/icons';
import { Textarea } from '@/components/ui/field';
import { useLayer } from '@/components/ui/field/shared';
import { MENU_ROW } from '@/components/ui/menu';
import { Head } from '@/components/ui/setting-rows/base';
import { cn } from '@/lib/cn';

export type Word = { start: number; end: number; query: string };

const NAME = /[A-Za-z0-9_.]/;

/** The word the caret is in or after; a `$[` opens a sensor's name, which runs to its `]`. */
export function wordAt(text: string, caret: number): Word | null {
  const before = text.slice(0, caret);
  const ref = /\$\[[^\]]*$/.exec(before);
  if (ref) {
    const close = text.indexOf(']', caret);
    const open = text.slice(caret, close === -1 ? undefined : close);
    const end = close === -1 || /[[$]/.test(open) ? caret : close + 1;
    return { start: ref.index, end, query: ref[0] };
  }
  const name = /[A-Za-z0-9_.]+$/.exec(before);
  if (!name) return null;
  let end = caret;
  while (end < text.length && NAME.test(text.charAt(end))) end += 1;
  return { start: name.index, end, query: name[0] };
}

/** Parameters, then sensors, whose name holds the word; nothing for a word already whole. */
export function suggest(query: string, parameters: string[], names: string[]): string[] {
  const ref = query.startsWith('$[');
  const q = (ref ? query.slice(2) : query).toLowerCase();
  if (!ref && !q) return [];
  const found = [
    ...(ref ? [] : parameters.filter((p) => p.toLowerCase().includes(q))),
    ...names.filter((n) => n.toLowerCase().includes(q)).map((n) => `$[${n}]`),
  ];
  return found.includes(query) ? [] : found;
}

/** The highlighted index, kept inside the list when it shrinks under the highlight. */
export const litIndex = (length: number, lit: number) =>
  length === 0 ? 0 : Math.min(Math.max(lit, 0), length - 1);

export function insertAt(text: string, word: Word, choice: string) {
  return {
    text: text.slice(0, word.start) + choice + text.slice(word.end),
    caret: word.start + choice.length,
  };
}

export type FormulaProps = {
  label: string;
  value: string;
  onChange: (formula: string) => void;
  parameters: string[];
  /** The other sensors, by name. */
  names: string[];
  /** Why the server could not read it. */
  error?: string | null;
  disabled?: boolean;
};

/** The formula under its head, as the panel's Value section shows one. */
export function FormulaField(props: FormulaProps) {
  return (
    <div className="grid gap-1 pb-1">
      <div
        className={cn(
          'flex h-row items-center gap-2.5 px-2 text-body',
          props.disabled && 'opacity-50',
        )}
      >
        <Head icon={Sigma} label={props.label} />
      </div>
      <FormulaInput {...props} className="mx-2 w-auto" />
    </div>
  );
}

/** The field and its suggestions alone, for a place that gives it a head of its own. */
export function FormulaInput({
  label,
  value,
  onChange,
  parameters,
  names,
  error,
  disabled,
  rows = 2,
  className,
}: FormulaProps & { rows?: number; className?: string }) {
  const layer = useLayer();
  const field = useRef<HTMLTextAreaElement>(null);
  const [word, setWord] = useState<Word | null>(null);
  const [lit, setLit] = useState(0);
  const boxId = useId();
  const listboxId = `${boxId}-listbox`;
  const errorId = `${boxId}-error`;
  const optionId = (i: number) => `${boxId}-option-${i}`;
  const shown = word ? suggest(word.query, parameters, names) : [];
  const open = shown.length > 0;
  const at = litIndex(shown.length, lit);

  const look = (el: HTMLTextAreaElement) => {
    setWord(el.selectionStart === el.selectionEnd ? wordAt(el.value, el.selectionStart) : null);
    setLit(0);
  };
  const choose = (choice: string) => {
    if (!word) return;
    const next = insertAt(value, word, choice);
    onChange(next.text);
    setWord(null);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  return (
    <div className="grid w-full min-w-0 gap-1">
      <Popover.Root open={open} onOpenChange={(next) => next || setWord(null)}>
        <Popover.Anchor asChild>
          <Textarea
            ref={field}
            aria-label={label}
            aria-invalid={error ? true : undefined}
            aria-autocomplete="list"
            aria-controls={open ? listboxId : undefined}
            aria-activedescendant={open ? optionId(at) : undefined}
            aria-describedby={error ? errorId : undefined}
            rows={rows}
            spellCheck={false}
            disabled={disabled}
            value={value}
            className={cn(
              'min-h-0 resize-none font-mono text-label disabled:opacity-50',
              className,
              error && 'ring-2! ring-danger! focus-visible:ring-danger!',
            )}
            onChange={(e) => {
              onChange(e.currentTarget.value);
              look(e.currentTarget);
            }}
            onClick={(e) => look(e.currentTarget)}
            onSelect={(e) => look(e.currentTarget)}
            onBlur={() => setWord(null)}
            onKeyDown={(e) => {
              if (!open) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const step = e.key === 'ArrowDown' ? 1 : -1;
                setLit((at + step + shown.length) % shown.length);
              } else if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                const choice = shown[at];
                if (choice !== undefined) choose(choice);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setWord(null);
              }
            }}
          />
        </Popover.Anchor>
        <Popover.Portal container={layer}>
          <Popover.Content
            id={listboxId}
            role="listbox"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            onOpenAutoFocus={(e) => e.preventDefault()}
            className="z-50 max-h-64 w-[var(--radix-popper-anchor-width)] min-w-56 overflow-y-auto rounded-md border border-border bg-card p-1 shadow-pop"
          >
            {shown.map((s, i) => (
              <button
                key={s}
                id={optionId(i)}
                type="button"
                role="option"
                aria-selected={i === at}
                // Kept from taking focus, so the field keeps its caret and does not blur shut.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(s)}
                className={cn(MENU_ROW, 'font-mono text-label', i === at && 'bg-muted')}
              >
                <span className="truncate">{s}</span>
              </button>
            ))}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {error ? (
        <p id={errorId} role="alert" className="px-2 text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
