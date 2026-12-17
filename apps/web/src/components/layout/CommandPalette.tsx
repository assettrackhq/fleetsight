// One way in to everything: ⌘K, or the search button in the sidebar. What it finds is the app's
// own `useHits`; Tab on a row with steps lists those. Built on native <dialog>, so the focus trap
// comes free.

import { useEffect, useId, useRef, useState } from 'react';
import type { Me } from '@/api';
import type { Hit } from '@/app/nav';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { Search, X } from '@/components/icons';
import { useGo } from '@/components/nav';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import type { FrameNav } from './Frame';

export function CommandPalette({
  me,
  useHits,
  opened,
  collapsed,
}: {
  me: Me;
  useHits: FrameNav['useHits'];
  opened?: FrameNav['opened'];
  /** The rail has no room for a label: the icon alone, with the shortcut in its tooltip. */
  collapsed: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // The frame keeps a second sidebar mounted for the drawer, display:none on whichever size
      // is not in use, so only the palette whose button is laid out answers the shortcut.
      if (!button.current?.checkVisibility() || event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(true);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={m.shell_tip_search_everything()}
        title={collapsed ? m.shell_tip_search_everything_shortcut() : undefined}
        // One pixel short of the rows' 10px and 36px, for the border: the glyph and the word then
        // sit on the menu's icon line and label edge.
        className={cn(
          'flex h-control w-full items-center rounded-lg text-body text-muted-foreground transition-colors',
          collapsed
            ? 'justify-center hover:bg-border/50'
            : 'relative border border-border bg-card pr-2 pl-[35px] hover:border-input',
        )}
      >
        <Search
          className={cn(
            'size-4 shrink-0',
            collapsed || 'pointer-events-none absolute top-1/2 left-[9px] -translate-y-1/2',
          )}
        />
        {collapsed ? null : (
          <>
            <span className="flex-1 truncate text-left">{m.common_button_search()}</span>
            <kbd className="rounded-md border border-border px-1.5 py-0.5 font-sans text-caption">
              ⌘K
            </kbd>
          </>
        )}
      </button>
      {open ? (
        <Dialog me={me} useHits={useHits} opened={opened} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

/** Mounted only while open, so the query and the highlight start fresh every time. */
function Dialog({
  me,
  useHits,
  opened,
  onClose,
}: {
  me: Me;
  useHits: FrameNav['useHits'];
  opened?: FrameNav['opened'];
  onClose: () => void;
}) {
  const navigate = useGo();
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const [step, setStep] = useState<Hit | null>(null);
  const needle = query.trim().toLowerCase();
  const found = useHits(step ? '' : query, me);
  const hits = step?.steps
    ? step.steps().filter((h) => h.label.toLowerCase().includes(needle))
    : found;
  const counts = new Map<string, number>();
  for (const h of hits) counts.set(h.group, (counts.get(h.group) ?? 0) + 1);
  const activeAt = hits.length > 0 ? Math.min(Math.max(at, 0), hits.length - 1) : -1;
  const active = activeAt >= 0 ? hits[activeAt] : undefined;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    input.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  function dismiss() {
    if (ref.current?.open) ref.current.close();
    onClose();
  }

  function go(hit: Hit | undefined) {
    if (!hit) return;
    // A row inside a step names its parent once it stands among the recent ones.
    opened?.(step ? { ...hit, note: step.label, ...(step.unit ? { unit: step.unit } : {}) } : hit);
    navigate(hit.to);
    dismiss();
  }

  function enter(parent: Hit | null) {
    setStep(parent);
    setQuery('');
    setAt(0);
  }

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it through onCancel below
    <dialog
      ref={ref}
      aria-label={m.shell_tip_search_everything()}
      // Escape takes back one thing at a time: the query, then the step, then the palette.
      onCancel={(event) => {
        event.preventDefault();
        if (query) {
          setQuery('');
          setAt(0);
        } else if (step) enter(null);
        else dismiss();
      }}
      onClick={(event) => {
        if (event.target === ref.current) dismiss();
      }}
      className="fixed inset-x-0 top-[14vh] mx-auto w-[calc(100vw-2rem)] max-w-xl rounded-xl border border-border bg-card p-0 text-foreground shadow-pop"
    >
      <div className="flex items-center gap-2.5 border-b border-border px-4">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        {step ? (
          <button
            type="button"
            onClick={() => enter(null)}
            title={m.shell_tip_back_to_everything()}
            className="flex h-6 max-w-40 shrink-0 items-center gap-1 rounded-md bg-muted px-2 text-label font-medium hover:bg-border"
          >
            <span className="truncate">{step.label}</span>
            <X className="size-3 shrink-0 text-muted-foreground" />
          </button>
        ) : null}
        <input
          ref={input}
          autoFocus
          value={query}
          placeholder={m.shell_field_search_everything()}
          aria-label={m.shell_tip_search_everything()}
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls={listId}
          aria-activedescendant={active ? `${listId}-${activeAt}` : undefined}
          autoComplete="off"
          onChange={(event) => {
            setQuery(event.target.value);
            setAt(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setAt((n) => Math.max(0, Math.min(n + 1, hits.length - 1)));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setAt((n) => Math.max(n - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              go(active);
            } else if (event.key === 'Tab' && !step && active?.steps) {
              event.preventDefault();
              enter(active);
            } else if (event.key === 'Backspace' && !query && step) {
              event.preventDefault();
              enter(null);
            }
          }}
          className="h-12 w-full bg-transparent text-field outline-none placeholder:text-muted-foreground"
        />
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label={m.shell_tip_search_everything()}
        className="max-h-80 overflow-y-auto p-1"
      >
        {hits.length === 0 ? (
          <p className="px-3 py-6 text-center text-body text-muted-foreground">
            {m.shell_empty_nothing_by_name()}
          </p>
        ) : null}
        {hits.map((hit, i) => (
          <Option
            key={hit.key}
            id={`${listId}-${i}`}
            hit={hit}
            heading={hit.group !== hits[i - 1]?.group ? hit.group : null}
            count={counts.get(hit.group) ?? 0}
            needle={needle}
            active={i === activeAt}
            onEnter={() => setAt(i)}
            onPick={() => go(hit)}
          />
        ))}
      </div>
      <p className="flex gap-3 border-t border-border px-4 py-2 text-caption text-muted-foreground">
        <Key k="↵" what={m.shell_text_key_open()} />
        {step ? (
          <Key k="⌫" what={m.shell_text_key_back()} />
        ) : active?.steps ? (
          <Key k="Tab" what={m.shell_text_key_actions()} />
        ) : null}
        <Key k="Esc" what={m.shell_text_key_close()} />
      </p>
    </dialog>
  );
}

function Option({
  id,
  hit,
  heading,
  count,
  needle,
  active,
  onEnter,
  onPick,
}: {
  id: string;
  hit: Hit;
  /** The group's name, on the first row of each group only. */
  heading: string | null;
  count: number;
  needle: string;
  active: boolean;
  onEnter: () => void;
  onPick: () => void;
}) {
  return (
    <>
      {heading ? (
        <p
          role="presentation"
          className="flex justify-between px-3 pt-3 pb-1 text-caption font-medium text-muted-foreground"
        >
          {heading}
          <span className="tabular-nums">{count}</span>
        </p>
      ) : null}
      <button
        type="button"
        id={id}
        role="option"
        aria-selected={active}
        onMouseEnter={onEnter}
        onClick={onPick}
        className={cn(
          'flex h-row w-full items-center gap-2.5 rounded-lg px-3 text-left transition-colors',
          active ? 'bg-muted text-foreground' : 'text-foreground hover:bg-muted/60',
        )}
      >
        {hit.unit ? <UnitVehicle unit={hit.unit} size={16} /> : null}
        {hit.icon ? <hit.icon className="size-4 shrink-0 text-muted-foreground" /> : null}
        <span className="min-w-0 flex-none truncate text-body font-medium">
          <Marked text={hit.label} needle={needle} />
        </span>
        <span className="min-w-0 flex-1 truncate text-right text-label text-muted-foreground">
          {hit.note}
        </span>
      </button>
    </>
  );
}

/** The name with the first run of letters that matched the query marked. */
function Marked({ text, needle }: { text: string; needle: string }) {
  const at = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-accent/15 text-inherit">
        {text.slice(at, at + needle.length)}
      </mark>
      {text.slice(at + needle.length)}
    </>
  );
}

function Key({ k, what }: { k: string; what: string }) {
  return (
    <span className="flex items-center gap-1">
      <kbd className="rounded border border-border px-1 font-sans">{k}</kbd>
      {what}
    </span>
  );
}
