// The list the map is read next to: every unit, two rows each, and what it is doing.
// The state filter, in the pane's ⋯, narrows the map and the table; the search narrows the list only.

import { type ReactNode, useState } from 'react';
import type { Sensor, Unit } from '@/api';
import { Check, Search, Sliders, VehicleFront } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { EmptyState, FailedState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { MoreMenu } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { ScrollArea } from '@/components/ui/scroll';
import { CAMERAS, healthLine, sensorsOf } from '@/domain/camera';
import { UNIT_META } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import type { Chip } from './chips';
import { UnitLine } from './UnitLine';

/** The pane's ⋯: which units it lists, by state, and what their lines show. */
export function StateMenu({
  status,
  onStatus,
  cameras,
  onBadges,
}: {
  status: string;
  onStatus: (value: string) => void;
  /** How many units' cameras need looking at. */
  cameras: number;
  /** Opens the editor of the badges; absent where the list only picks units. */
  onBadges?: () => void;
}) {
  const mark = (value: string) =>
    value === status ? <Check className="text-accent!" /> : <span className="size-4" />;
  return (
    <MoreMenu
      label={m.common_term_settings()}
      items={[
        {
          label: m.monitoring_select_all_states(),
          icon: mark('all'),
          onSelect: () => onStatus('all'),
        },
        ...Object.entries(UNIT_META).map(([value, meta]) => ({
          label: meta.label,
          icon: mark(value),
          onSelect: () => onStatus(value),
        })),
        {
          label: m.monitoring_select_cameras({ count: cameras }),
          icon: mark(CAMERAS),
          onSelect: () => onStatus(CAMERAS),
        },
        ...(onBadges
          ? [
              {
                label: m.monitoring_title_badges(),
                icon: <Sliders />,
                onSelect: onBadges,
              },
            ]
          : []),
      ]}
    />
  );
}

/** The pane's title, naming the state it is narrowed to. */
export const unitsTitle = (status: string, cameras: number) =>
  status === 'all'
    ? m.common_term_units()
    : status === CAMERAS
      ? m.monitoring_title_cameras({ count: cameras })
      : m.monitoring_title_units_state({
          state: UNIT_META[status as keyof typeof UNIT_META]?.label ?? status,
        });

/** What the lines show beside the unit, and what a click there does. */
export type Lines = {
  /** The badges chosen for the whole list, in order. */
  chips: Chip[];
  /** Every unit's readings by its id; null while they load. */
  readings: Map<string, Sensor[]> | null;
  error: string | null;
  onSensor: (unitId: string, key: string | null) => void;
};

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
  health = false,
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
  /** Each line says what is wrong with the camera rather than where the unit is. */
  health?: boolean;
  /** The badges on each line; without it a line is only picked from, as on the live wall. */
  lines?: Lines;
  /** Over the list and under the search, out of what scrolls: the editor of the badges. */
  above?: ReactNode;
  className?: string;
}) {
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  // The search narrows this list alone: the map answers to the state filter above it.
  const found = needle
    ? (units ?? []).filter((unit) =>
        `${unit.name} ${unit.plate} ${unit.ident}`.toLowerCase().includes(needle),
      )
    : units;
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
          ) : (
            <ul>
              {found.map((unit) => (
                <li key={unit.id}>
                  <UnitLine
                    unit={unit}
                    chosen={unit.id === chosen || (picked?.includes(unit.id) ?? false)}
                    marked={picked !== undefined}
                    place={health ? healthLine(unit) : undefined}
                    onPick={() => onPick(unit.id)}
                    chips={lines?.chips}
                    sensors={
                      lines?.readings
                        ? sensorsOf(unit, lines.readings.get(unit.id) ?? [])
                        : undefined
                    }
                    onSensor={(key) => lines?.onSensor(unit.id, key)}
                  />
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
      </div>
    </Panel>
  );
}
