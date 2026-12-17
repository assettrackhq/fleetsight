// One box to narrow a list: typing offers what it can be narrowed to (units first), a pick
// becomes a chip in the box, the ⚙ beside it holds how the list is shown, and the page's one way to
// make another of what it lists is a labelled button of its own. It replaces a row of selects and a
// calendar, which cost a click each to say nothing.

import * as Popover from '@radix-ui/react-popover';
import { type ReactNode, useEffect, useState } from 'react';
import { Plus, Search, Sliders, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useLayer } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export type Chip = { key: string; label: string; onRemove: () => void };
export type Pick = {
  group: string;
  label: string;
  also?: string;
  /** How many rows the list would hold with this picked, where the screen can tell. */
  count?: number;
  pick: () => void;
};

/** How many offers show at once: past this, typing more is quicker than scrolling. */
const OFFERS = 8;

/** A delayed off that a new schedule restarts; cancel stops it when the owner unmounts. */
export function delayedOff(ms: number, off: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    schedule() {
      globalThis.clearTimeout(timer);
      timer = globalThis.setTimeout(off, ms);
    },
    cancel() {
      globalThis.clearTimeout(timer);
      timer = undefined;
    },
  };
}

export function FindBar({
  chips,
  picks,
  placeholder,
  settings,
  settingsLabel = m.parts_tip_view_options(),
  onText,
  create,
}: {
  chips: Chip[];
  /** Everything the list can be narrowed to; typing filters it by label and `also`. */
  picks: Pick[];
  placeholder: string;
  /** The ⚙'s content: layout and the like. */
  settings?: ReactNode;
  /** What the ⚙ button is called to a screen reader and in its tooltip. */
  settingsLabel?: string;
  /** Free text: the typed words themselves become a pick, after the matches. */
  onText?: (text: string) => void;
  /** The page's one way to make another of what it lists, a visible button beside the search. */
  create?: { label: string; onSelect: () => void };
}) {
  const layer = useLayer();
  const [text, setText] = useState('');
  const [focus, setFocus] = useState(false);
  const [closeLater] = useState(() => delayedOff(150, () => setFocus(false)));
  useEffect(() => closeLater.cancel, [closeLater]);
  const needle = text.trim().toLowerCase();
  const offers = needle
    ? picks
        .filter((p) => `${p.label} ${p.also ?? ''}`.toLowerCase().includes(needle))
        .slice(0, OFFERS)
        .concat(
          onText
            ? [
                {
                  group: m.common_term_text(),
                  label: m.common_text_quoted({ text: text.trim() }),
                  pick: () => onText(text.trim()),
                },
              ]
            : [],
        )
    : [];
  const take = (p: Pick) => {
    p.pick();
    setText('');
  };
  return (
    <div className="flex w-full items-center gap-2">
      <div className="relative min-w-0 flex-1">
        <label className="flex min-h-control w-full flex-wrap items-center gap-1.5 rounded-md border border-input bg-card px-2.5 py-0.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          {chips.map((c) => (
            <span
              key={c.key}
              className="inline-flex h-5.5 shrink-0 items-center gap-1 rounded-md bg-accent/12 pr-1 pl-2 text-label font-medium text-accent"
            >
              {c.label}
              <button
                type="button"
                aria-label={m.common_tip_remove({ label: c.label })}
                onClick={c.onRemove}
                className="grid size-4 place-items-center rounded hover:bg-accent/20"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <input
            value={text}
            aria-label={placeholder}
            placeholder={chips.length ? '' : placeholder}
            onChange={(e) => setText(e.currentTarget.value)}
            onFocus={() => {
              closeLater.cancel();
              setFocus(true);
            }}
            onBlur={() => closeLater.schedule()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && offers[0]) take(offers[0]);
              else if (e.key === 'Escape') setText('');
              else if (e.key === 'Backspace' && text === '' && chips.length)
                chips.at(-1)?.onRemove();
            }}
            className="h-6 min-w-24 flex-1 bg-transparent text-body outline-none placeholder:text-muted-foreground"
          />
        </label>
        {focus && offers.length > 0 ? (
          <ul className="absolute inset-x-0 top-full z-40 mt-1 max-h-80 overflow-y-auto rounded-md border border-border bg-card p-1 shadow-pop">
            {offers.map((p, i) => (
              <li key={`${p.group}:${p.label}`}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => take(p)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-md px-2.5 py-1.5 text-left text-body hover:bg-muted',
                    i === 0 && 'bg-muted/60',
                    p.count === 0 && 'text-muted-foreground',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{p.label}</span>
                  <span className="shrink-0 text-caption text-muted-foreground">{p.group}</span>
                  {p.count === undefined ? null : (
                    <span className="w-8 shrink-0 text-right text-caption tabular-nums text-muted-foreground">
                      {p.count}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {settings ? (
        <Popover.Root>
          <Popover.Trigger asChild>
            <Button variant="outline" size="icon" aria-label={settingsLabel} title={settingsLabel}>
              <Sliders className="size-4" />
            </Button>
          </Popover.Trigger>
          <Popover.Portal container={layer}>
            <Popover.Content
              align="start"
              sideOffset={4}
              className="z-50 w-64 space-y-3 rounded-md border border-border bg-card p-3 shadow-pop"
            >
              {settings}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
      {create ? (
        <Button variant="primary" onClick={create.onSelect}>
          <Plus className="size-4" /> {create.label}
        </Button>
      ) : null}
    </div>
  );
}

/** One labelled row of the ⚙. */
export function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-caption font-semibold tracking-wide text-muted-foreground uppercase">
        {label}
      </p>
      {children}
    </div>
  );
}
