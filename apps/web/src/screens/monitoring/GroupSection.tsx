// One folding section of the unit list: its arrow, name, number of units and the open tasks of
// all of them. Only the name is cut, so the counts stay readable at the list's narrowest.

import type { ReactNode } from 'react';
import { ChevronRight, ClipStack } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { m } from '@/paraglide/messages.js';
import type { UnitSection } from './groups';

export function GroupSection({
  section,
  children,
}: {
  section: UnitSection;
  /** One list item per unit of the section. */
  children: ReactNode;
}) {
  const name = section.group?.name ?? m.monitoring_title_ungrouped();
  const tasks = section.units.reduce((n, unit) => n + unit.openEvents, 0);
  const tasksLabel = m.monitoring_tip_open_tasks({ count: tasks });
  return (
    <details open className="group/section">
      <summary className="flex min-h-row cursor-pointer items-center gap-1.5 border-b border-border/60 bg-muted/40 px-2.5 pr-2 summary-reset select-none hover:bg-muted">
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/section:rotate-90" />
        <span className="min-w-0 flex-1 truncate text-body font-medium" title={name}>
          {name}
        </span>
        <span className="shrink-0 text-label whitespace-nowrap tabular-nums text-muted-foreground">
          {m.parts_text_units({ count: section.units.length })}
        </span>
        {tasks > 0 ? (
          <span
            role="img"
            aria-label={tasksLabel}
            title={tasksLabel}
            className="inline-flex shrink-0"
          >
            <Badge tone="accent">
              <ClipStack className="size-3.25" />
              {tasks}
            </Badge>
          </span>
        ) : null}
      </summary>
      <ul>{children}</ul>
    </details>
  );
}
