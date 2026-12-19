// A side panel's settings as one kind of row: icon, name, the current value muted on the right.
// A click opens the row's menu under its right edge: one of a list, several of a list, or a small
// editor of its own. Rows sit under a plain caption in a group, or in a page section at a table
// row's height, divided by a rule; inside a flat settings host they also drop the card.

import * as Popover from '@radix-ui/react-popover';
import {
  type ComponentType,
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useState,
} from 'react';
import { Check, ChevronRight } from '@/components/icons';
import { FlatHost, HostHeading } from '@/components/layout/ContentContext';
import { useLayer } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Card, CardHead } from '../card';
import { SearchField } from '../field';
import { MENU_ROW } from '../menu';

export type Icon = ComponentType<{ className?: string }>;

/** Past this many options a menu opens with a search box. */
const SEARCH_FROM = 8;

const ROW_BASE =
  'flex h-row w-full items-center gap-2.5 text-left outline-none transition-colors focus-visible:bg-muted pointer-coarse:h-11';

const SIDE_ROW = cn(ROW_BASE, 'rounded-md px-2 text-body');
const TABLE_ROW = cn(ROW_BASE, 'px-4 text-label border-border/60 border-b last:border-b-0');
const FLAT_ROW = cn(
  ROW_BASE,
  'border-border/60 border-b px-4 text-label last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
);
const FLAT_SECTION_ROW = cn(
  ROW_BASE,
  'border-border/60 border-b px-0 text-label last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
);

export const ROW = cn(SIDE_ROW, 'hover:bg-muted');

/** The one width of a setting row's control, so a field, a pick and a colour share both edges.
 *  A narrow row shrinks it; nothing lets it grow past this. */
export const CONTROL_W = 'w-64 min-w-0 max-w-full';

const InSection = createContext(false);

/** The row's look where it sits: a flat settings host, a page section, or a side panel. */
export const useRowClass = (interactive = true) => {
  const flat = useContext(FlatHost);
  const inSection = useContext(InSection);
  if (flat) return cn(inSection ? FLAT_SECTION_ROW : FLAT_ROW, interactive && 'hover:bg-muted/50');
  return cn(inSection ? TABLE_ROW : SIDE_ROW, interactive && 'hover:bg-muted');
};

export function Head({ icon: Icon, label }: { icon: Icon; label: string }) {
  return (
    <>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="shrink-0">{label}</span>
    </>
  );
}

/** A caption over a few rows: Data, Display. */
export function RowGroup({ title, children }: { title: string; children: ReactNode }) {
  const flat = useContext(FlatHost);
  const inSection = useContext(InSection);
  if (flat && inSection)
    return (
      <section className="mt-8 grid first:mt-0">
        <h3 className="pb-1.5 text-body font-semibold">{title}</h3>
        {children}
      </section>
    );
  if (flat)
    return (
      <section className="mt-8 grid py-2 first:mt-0">
        <h3 className="px-4 pt-1 pb-1.5 text-body font-semibold">{title}</h3>
        {children}
      </section>
    );
  return (
    <section className="grid px-2 py-2">
      <h3 className="px-2 pt-1 pb-1.5 text-label text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/**
 * A settings page's section, full width and boxed as the units table is: its name in the head, an
 * optional `lead` (a preview) under it, then the rows. Each row must be a direct child, or the
 * dividers skip.
 */
export function RowSection({
  title,
  action,
  lead,
  children,
}: {
  title: string;
  action?: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
}) {
  const heading = useContext(HostHeading);
  const flat = useContext(FlatHost);
  if (flat)
    return (
      <section className="grid">
        {title === heading ? null : <CardHead title={title} action={action} />}
        {lead}
        <div className="grid">
          <InSection.Provider value>{children}</InSection.Provider>
        </div>
      </section>
    );
  return (
    <Card className="overflow-hidden">
      {title === heading ? null : <CardHead title={title} action={action} />}
      {lead}
      <div className="grid">
        <InSection.Provider value>{children}</InSection.Provider>
      </div>
    </Card>
  );
}

/** A row that opens `children`, handed a way to close it. */
export function MenuRow({
  icon,
  label,
  value,
  children,
  disabled,
  className,
}: {
  icon: Icon;
  label: string;
  value: ReactNode;
  children: (close: () => void) => ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(false);
  const row = useRowClass();
  // Closed for good, not hidden: it must not come back when the row is enabled again.
  if (disabled && open) setOpen(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        disabled={disabled}
        className={cn(row, 'data-[state=open]:bg-muted disabled:opacity-50')}
      >
        <Head icon={icon} label={label} />
        <span className={cn(CONTROL_W, 'ml-auto flex items-center justify-end gap-2')}>
          <span className="min-w-0 truncate text-muted-foreground">{value}</span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        </span>
      </Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            'z-50 max-h-[min(24rem,var(--popup-height))] min-w-56 overflow-y-auto rounded-md border border-border bg-card p-1 shadow-pop',
            className,
          )}
        >
          {children(() => setOpen(false))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** `group` captions a run of options: Groups over the groups, Units over the units. `icon` leads
 *  the label: a picture of what the option is. */
type Option = { value: string; label: string; group?: string; icon?: ReactNode };

/** The options, with a search box once there are enough to need one; it matches a label or its group. */
export function Options({
  options,
  on,
  onPick,
}: {
  options: Option[];
  on: (value: string) => boolean;
  onPick: (value: string) => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = options.filter(
    (o) => o.label.toLowerCase().includes(q) || o.group?.toLowerCase().includes(q),
  );
  return (
    <>
      {options.length > SEARCH_FROM ? (
        <SearchField
          aria-label={m.common_button_search()}
          placeholder={m.common_button_search()}
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          className="mb-1"
        />
      ) : null}
      <div>
        {shown.map((o, i) => (
          <Fragment key={o.value}>
            {o.group && o.group !== shown[i - 1]?.group ? (
              <h3 className="px-2.5 pt-2 pb-1 text-label text-muted-foreground">{o.group}</h3>
            ) : null}
            <button
              type="button"
              aria-pressed={on(o.value)}
              onClick={() => onPick(o.value)}
              className={MENU_ROW}
            >
              {o.icon}
              <span className="flex-1 truncate">{o.label}</span>
              {on(o.value) ? <Check className="size-3.5 shrink-0 text-accent" /> : null}
            </button>
          </Fragment>
        ))}
      </div>
    </>
  );
}

/** One of a list. */
export function PickRow({
  icon,
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <MenuRow
      icon={icon}
      label={label}
      disabled={disabled}
      value={options.find((o) => o.value === value)?.label}
    >
      {(close) => (
        <Options
          options={options}
          on={(v) => v === value}
          onPick={(v) => {
            onChange(v);
            close();
          }}
        />
      )}
    </MenuRow>
  );
}

/** Several of a list; none picked reads as all. The menu stays open while ticking. */
export function PickManyRow({
  icon,
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  options: Option[];
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
}) {
  const shown = options.filter((o) => value.includes(o.value)).map((o) => o.label);
  return (
    <MenuRow
      icon={icon}
      label={label}
      disabled={disabled}
      value={shown.length === 0 ? m.common_select_all() : shown.join(', ')}
    >
      {() => (
        <Options
          options={options}
          on={(v) => value.includes(v)}
          onPick={(v) =>
            onChange(
              options
                .filter((o) => (o.value === v ? !value.includes(v) : value.includes(o.value)))
                .map((o) => o.value),
            )
          }
        />
      )}
    </MenuRow>
  );
}
