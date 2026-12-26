// The list the map is read next to: every unit, two rows each, and what it is doing.
// The list menu's group narrows the list and the map; the search narrows the list only.

import { type ReactNode, useState } from 'react';
import type { Sensor, Unit, UnitGroup } from '@/api';
import { Search, VehicleFront } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { EmptyState, FailedState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { ScrollArea } from '@/components/ui/scroll';
import { sensorsOf } from '@/domain/camera';
import { m } from '@/paraglide/messages.js';
import type { Chip } from './chips';
import { GroupSection } from './GroupSection';
import { groupSections, type UnitSection, unitsInGroup } from './groups';
import { UnitLine } from './UnitLine';

/** What the lines show beside the unit, and what a click there does. */
export type Lines = {
  /** The badges chosen for the whole list, in order. */
  chips: Chip[];
  /** Every unit's readings by its id; null while they load. */
  readings: Map<string, Sensor[]> | null;
  error: string | null;
  onSensor: (unitId: string, key: string | null) => void;
};

/**
 * The sections the units are shown under, or null for one flat list: grouped is off or the install
 * has no group. A picked group narrows the list to its one section.
 */
export function sectionsOf(
  units: Unit[],
  groups: UnitGroup[] | null | undefined,
  grouped: boolean,
  group: string | null,
): UnitSection[] | null {
  if (!grouped || !groups?.length) return null;
  const chosen = group ? groups.find((one) => one.id === group) : undefined;
  if (chosen) return [{ key: chosen.id, group: chosen, units }];
  return groupSections(units, groups);
}

export function Worklist({
  units,
  error = null,
  onRetry,
  chosen,
  onPick,
  picked,
  empty = m.common_empty_no_units(),
  menu,
  title = m.common_term_units(),
  groups = null,
  grouped = false,
  group = null,
  lines,
  above,
  className,
}: {
  units: Unit[] | null;
  /** Why the units could not be loaded; the pane offers a retry instead of skeleton rows. */
  error?: string | null;
  onRetry?: () => void;
  chosen: string | null;
  onPick: (id: string) => void;
  /** Several units marked at once, such as those on the live wall. */
  picked?: string[];
  /** What an empty list says before anything is searched for. */
  empty?: string;
  /** The pane's ⋯, after its search. */
  menu?: ReactNode;
  title?: string;
  /** The install's groups, or null while they load: the sections a grouped list splits into. */
  groups?: UnitGroup[] | null;
  /** Whether the list is split into a folding section per group. */
  grouped?: boolean;
  /** The group the list and the map are narrowed to, if one was picked. */
  group?: string | null;
  /** The badges on each line; without it a line is only picked from, as on the live wall. */
  lines?: Lines;
  /** Over the list and under the search, out of what scrolls: the editor of the badges. */
  above?: ReactNode;
  className?: string;
}) {
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  // The search narrows this list alone: the map answers to the group filter above it.
  const listed = units ? unitsInGroup(units, groups, group) : null;
  const found = needle
    ? (listed ?? []).filter((unit) =>
        `${unit.name} ${unit.plate} ${unit.ident}`.toLowerCase().includes(needle),
      )
    : listed;
  const sections = found?.length ? sectionsOf(found, groups, grouped, group) : null;
  const render = (unit: Unit) => (
    <UnitLine
      key={unit.id}
      unit={unit}
      chosen={unit.id === chosen || (picked?.includes(unit.id) ?? false)}
      marked={picked !== undefined}
      onPick={() => onPick(unit.id)}
      chips={lines?.chips}
      sensors={lines?.readings ? sensorsOf(unit, lines.readings.get(unit.id) ?? []) : undefined}
      onSensor={(key) => lines?.onSensor(unit.id, key)}
    />
  );
  return (
    <Panel
      title={title}
      expandable={false}
      className={className}
      scroll={false}
      actions={
        <Button
          variant="ghost"
          size="icon"
          onClick={() => {
            setFinding((on) => !on);
            if (finding) setQuery('');
          }}
          aria-expanded={finding}
          aria-label={m.monitoring_tip_find_unit()}
          title={m.monitoring_tip_find_unit()}
        >
          <Search className="size-4" />
        </Button>
      }
      menu={menu}
    >
      {finding ? (
        <div className="shrink-0 border-b border-border p-2">
          <SearchField
            value={query}
            autoFocus
            placeholder={m.monitoring_field_find_unit()}
            aria-label={m.monitoring_tip_find_unit()}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.stopPropagation();
              setQuery('');
              setFinding(false);
            }}
          />
        </div>
      ) : null}
      {above}
      {lines?.error && lines.chips.some((chip) => chip.group === 'sensors') ? (
        <div className="shrink-0 border-b border-border px-4 py-2">
          <Problem error={lines.error} />
        </div>
      ) : null}
      {/* Measured out here: inside, a system's scrollbar would take its width off the steps. */}
      <div className="@container/list flex min-h-0 flex-1 flex-col">
        <ScrollArea className="flex-1">
          {error && !units ? (
            <FailedState
              title={m.common_error_unreachable()}
              error={error}
              onRetry={() => onRetry?.()}
            />
          ) : !units || !found ? (
            <Skeletons n={6} className={ROW_SKELETON} />
          ) : found.length === 0 ? (
            <EmptyState
              icon={<VehicleFront />}
              title={units.length === 0 ? empty : m.common_empty_nothing_matches()}
            />
          ) : sections ? (
            sections.map((section) => (
              <GroupSection key={section.key} section={section}>
                {section.units.map((unit) => (
                  <li key={unit.id}>{render(unit)}</li>
                ))}
              </GroupSection>
            ))
          ) : (
            <ul>
              {found.map((unit) => (
                <li key={unit.id}>{render(unit)}</li>
              ))}
            </ul>
          )}
        </ScrollArea>
      </div>
    </Panel>
  );
}
