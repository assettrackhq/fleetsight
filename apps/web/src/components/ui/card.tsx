// Card surface and the coloured icon tile that heads most cards in the reference design.
import { type ReactNode, useContext } from 'react';
import { FlatHost } from '@/components/layout/ContentContext';
import { cn } from '@/lib/cn';
import { CopyField, CopyHint } from './copy';
import { TONE_TILE, type Tone } from './tone';

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  const flat = useContext(FlatHost);
  return (
    <div
      className={cn(
        !flat && 'rounded-lg border border-border bg-card shadow-card',
        className,
        flat && 'overflow-visible',
      )}
    >
      {children}
    </div>
  );
}

export function CardHead({
  title,
  hint,
  action,
  className,
  titleClassName,
}: {
  title: ReactNode;
  /** The line that says what the card is counting, or over what window. */
  hint?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** A long caption can wrap rather than hide its important qualifier. */
  titleClassName?: string;
}) {
  const flat = useContext(FlatHost);
  if (flat)
    return (
      <div className={cn('grid gap-1 pb-2', className)}>
        <div className="flex items-center gap-2">
          <h3
            className={cn('min-w-0 flex-1 text-body font-semibold', titleClassName ?? 'truncate')}
          >
            {title}
          </h3>
          {action ? <span className="flex shrink-0 items-center gap-1.5">{action}</span> : null}
        </div>
        {hint ? <p className="text-label text-muted-foreground">{hint}</p> : null}
      </div>
    );
  // The same header as a pane on the map: one line, a rule under it, so every box reads alike.
  return (
    <div
      className={cn(
        'flex h-head shrink-0 items-center gap-2 border-b border-border pr-2 pl-4',
        className,
      )}
    >
      <h3 className="min-w-0 truncate text-body font-semibold">{title}</h3>
      {hint ? (
        <span className="min-w-0 truncate text-label text-muted-foreground">{hint}</span>
      ) : null}
      <span className="ml-auto flex shrink-0 items-center gap-1.5">{action}</span>
    </div>
  );
}

export function Tile({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4',
        TONE_TILE[tone],
      )}
    >
      {children}
    </span>
  );
}

/**
 * One line of a definition list: the label on the left, the value right-aligned. Camera health,
 * sensors and the unit card are all the same shape, so they are the same component.
 */
export function Fact({
  label,
  value,
  note,
  raw = false,
  quiet = false,
  copy,
}: {
  label: ReactNode;
  value: ReactNode;
  /** Text a click on the value puts on the clipboard. */
  copy?: string;
  note?: string;
  /**
   * A parameter under the device's own name: monospace, tighter, and the label is what truncates,
   * because a `jt808.0xeb_0x00b2` is long while the value it holds is short.
   */
  raw?: boolean;
  /** A zero or empty value: shown, but quieter, so the values that say something stand out. */
  quiet?: boolean;
}) {
  const shown = <span className={cn('block', !raw && 'truncate')}>{value}</span>;
  const row = cn(
    'flex items-baseline justify-between gap-3 px-4 border-border/60 border-b last:border-b-0',
    raw ? 'py-1.5 font-mono text-label' : 'py-2',
  );
  const term = (
    <dt className={cn('text-muted-foreground', raw ? 'min-w-0 truncate' : 'shrink-0')}>{label}</dt>
  );
  const told = cn(
    'relative text-right',
    raw ? 'shrink-0' : 'min-w-0',
    quiet && 'text-muted-foreground',
  );
  const extra = note ? (
    <span className="block text-caption text-muted-foreground">{note}</span>
  ) : null;
  if (!copy)
    return (
      <div className={row}>
        {term}
        <dd className={told}>
          {shown}
          {extra}
        </dd>
      </div>
    );
  // The mark sits in the gap before the value, so a right-aligned value never loses its end to it.
  return (
    <CopyField text={copy} className={row}>
      {term}
      <dd className={told}>
        <CopyHint className="absolute top-[0.6em] right-full mr-1.5 -translate-y-1/2" />
        {shown}
        {extra}
      </dd>
    </CopyField>
  );
}
