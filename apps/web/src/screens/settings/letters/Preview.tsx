import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Moon, Sun } from '@/components/icons';
import { Segmented } from '@/components/ui/tabs';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export type Kind = 'single' | 'digest';
export type Scheme = 'light' | 'dark';

/** The part of the letter that changed, and a counter so the same part can flash twice running. */
export interface Flash {
  part: string;
  n: number;
}

const FLASH_MS = 1100;

/// A letter's own parts live in the frame's document, the header's in this component; both are lit
/// the same way, for a moment, so the eye finds what the field it just edited did.
function light(doc: Document, part: string) {
  const el = doc.querySelector<HTMLElement>(`[data-part="${part}"]`);
  if (!el) return;
  el.style.transition = 'outline-color 0.2s';
  const warning = getComputedStyle(document.documentElement).getPropertyValue('--warning').trim();
  el.style.outline = `2px solid ${warning || 'currentColor'}`;
  el.style.outlineOffset = '3px';
  setTimeout(() => {
    el.style.outlineColor = 'transparent';
  }, FLASH_MS);
}

/**
 * The letter as a mail client draws it: the header lines a reader sees first, then the markup in a
 * frame of its own so the console's styles cannot reach it. The frame is written in place rather
 * than reloaded, so typing does not blink it or send it back to the top.
 */
export function LetterPreview({
  kind,
  onKind,
  scheme,
  onScheme,
  html,
  subject,
  from,
  replyTo,
  off,
  flash,
}: {
  kind: Kind;
  onKind: (next: Kind) => void;
  scheme: Scheme;
  onScheme: (next: Scheme) => void;
  html: string;
  subject: string;
  from: string;
  replyTo: string;
  off: boolean;
  flash: Flash | null;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [lit, setLit] = useState<string | null>(null);

  useLayoutEffect(() => {
    const doc = frame.current?.contentDocument;
    const box = frame.current;
    if (!doc || !box) return;
    const top = doc.scrollingElement?.scrollTop ?? 0;
    doc.open();
    doc.write(html);
    doc.close();
    box.style.height = `${doc.documentElement.scrollHeight}px`;
    if (doc.scrollingElement) doc.scrollingElement.scrollTop = top;
  }, [html]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `n` is a new change to show
  useEffect(() => {
    if (!flash) return;
    const doc = frame.current?.contentDocument;
    if (doc) light(doc, flash.part);
    setLit(flash.part);
    const off = setTimeout(() => setLit(null), FLASH_MS);
    return () => clearTimeout(off);
  }, [flash?.n]);

  const line = (part: string) =>
    cn(
      'rounded-sm px-1 transition-colors duration-200',
      lit === part && 'bg-warning/25 outline outline-warning',
    );

  return (
    <div className="grid gap-3 rounded-xl bg-muted/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          value={kind}
          onChange={onKind}
          options={[
            { value: 'single', label: m.settings_tab_letter_single() },
            { value: 'digest', label: m.settings_tab_letter_digest() },
          ]}
        />
        <Segmented
          iconsOnly
          value={scheme}
          onChange={onScheme}
          options={[
            {
              value: 'light',
              label: m.settings_tab_scheme_light(),
              icon: <Sun className="size-4" />,
            },
            {
              value: 'dark',
              label: m.settings_tab_scheme_dark(),
              icon: <Moon className="size-4" />,
            },
          ]}
        />
      </div>
      {off ? (
        <p className="rounded-md bg-warning/15 px-3 py-2 text-label text-foreground">
          {m.settings_text_letter_off()}
        </p>
      ) : null}
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-border border-b px-3 py-2.5 text-label">
          <dt className="text-muted-foreground">{m.settings_text_mail_from()}</dt>
          <dd className={cn('min-w-0 truncate', line('from'))}>{from}</dd>
          {replyTo ? (
            <>
              <dt className="text-muted-foreground">{m.settings_text_mail_reply()}</dt>
              <dd className={cn('min-w-0 truncate', line('from'))}>{replyTo}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">{m.settings_field_letter_subject()}</dt>
          <dd className={cn('min-w-0 font-medium', line('subject'))}>{subject}</dd>
        </dl>
        <iframe
          ref={frame}
          title={m.settings_text_letter_frame()}
          sandbox="allow-same-origin"
          className="block w-full border-0"
        />
      </div>
    </div>
  );
}
