// A side panel's settings as one kind of row: icon, name, the current value at the right. Rows sit
// under a plain caption in a group, or in a page section at a table row's height, divided by a
// rule; inside a flat settings host they also drop the card.

import { type ComponentType, createContext, type ReactNode, useContext } from 'react';
import { FlatHost, HostHeading } from '@/components/layout/ContentContext';
import { cn } from '@/lib/cn';
import { Card, CardHead } from '../card';
import { FLAT_INSET, FLAT_ROW_BLEED, flatLine } from '../flat';

export type Icon = ComponentType<{ className?: string }>;

const ROW_BASE =
  'flex h-row w-full items-center gap-2.5 text-left outline-none transition-colors focus-visible:bg-muted pointer-coarse:h-11';

const SIDE_ROW = cn(ROW_BASE, 'rounded-md px-2 text-body');
const TABLE_ROW = cn(ROW_BASE, 'px-4 text-label border-border/60 border-b last:border-b-0');
const FLAT_FOCUS =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring';
const FLAT_ROW = cn(
  ROW_BASE,
  `rounded-lg ${FLAT_INSET} mx-1 w-[calc(100%-0.5rem)] text-label`,
  flatLine(true, true),
  'last:after:hidden',
  FLAT_FOCUS,
);
const FLAT_SECTION_ROW = cn(
  ROW_BASE,
  `${FLAT_ROW_BLEED} rounded-lg ${FLAT_INSET} text-label`,
  flatLine(true, true),
  'last:after:hidden',
  FLAT_FOCUS,
);

export const ROW = cn(SIDE_ROW, 'hover:bg-muted');

/**
 * A block of rows in a group: padded in a side panel, and at the content edges inside a flat
 * settings pane, where each row's tint reaches past them.
 */
export function SectionRows({
  className = 'py-2',
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const flat = useContext(FlatHost);
  return (
    <InSection.Provider value={flat}>
      <div className={cn('grid', !flat && 'px-2', className)}>{children}</div>
    </InSection.Provider>
  );
}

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
  titleClassName,
  lead,
  children,
}: {
  title: string;
  action?: ReactNode;
  titleClassName?: string;
  lead?: ReactNode;
  children: ReactNode;
}) {
  const heading = useContext(HostHeading);
  const flat = useContext(FlatHost);
  if (flat)
    return (
      <section className="grid grid-cols-[minmax(0,1fr)]">
        {title === heading ? null : (
          <CardHead title={title} action={action} titleClassName={titleClassName} />
        )}
        {lead}
        <div className="grid grid-cols-[minmax(0,1fr)]">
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
