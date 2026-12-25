// The list the map is read next to: every unit, one line each, and what it is doing.
// The state filter, in the pane's ⋯, narrows the map and the table; the search narrows the list only.

import { type ReactNode, useState } from 'react';
import type { Unit } from '@/api';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { Check, ClipStack, Search, VehicleFront } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, FailedState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { MoreMenu } from '@/components/ui/menu';
import { Panel } from '@/components/ui/panel';
import { ScrollArea } from '@/components/ui/scroll';
import { CAMERAS, healthLine } from '@/domain/camera';
import { UNIT_META } from '@/domain/meta';
import { speed } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** The pane's ⋯: which units it lists, by state. The pane's other settings join it here. */
export function StateMenu({
  status,
  onStatus,
  cameras,
}: {
  status: string;
  onStatus: (value: string) => void;
  /** How many units' cameras need looking at. */
  cameras: number;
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

export function Worklist({
  units,
  error = null,
  onRetry,
  chosen,
  onPick,
  picked,
  bare = false,
  empty = m.common_empty_no_units(),
  menu,
  title = m.common_term_units(),
  health = false,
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
  /** Without the count of open tasks on each line. */
  bare?: boolean;
  /** What an empty list says before anything is searched for. */
  empty?: string;
  /** The pane's ⋯, after its search. */
  menu?: ReactNode;
  title?: string;
  /** Each line says what is wrong with the camera rather than where the unit is. */
  health?: boolean;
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
          <ul className="divide-y divide-border">
            {found.map((unit) => (
              <li key={unit.id} className="border-b border-border/60 last:border-b-0">
                <UnitRow
                  unit={unit}
                  chosen={unit.id === chosen || (picked?.includes(unit.id) ?? false)}
                  marked={picked !== undefined}
                  bare={bare}
                  health={health}
                  onPick={() => onPick(unit.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
    </Panel>
  );
}

/** Name and plate, then the one line that answers "what is it doing": speed, or how long it has not. */
function UnitRow({
  unit,
  chosen,
  marked,
  bare,
  health,
  onPick,
}: {
  unit: Unit;
  chosen: boolean;
  health: boolean;
  /** One of several picked: an accent tint and bar, so the set reads at a glance. */
  marked: boolean;
  bare: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-current={chosen}
      className={cn(
        UNIT_LINE,
        'w-full text-left transition-colors',
        chosen
          ? marked
            ? 'bg-accent/10 shadow-[inset_3px_0_0_var(--accent)]'
            : 'bg-muted'
          : 'hover:bg-muted',
      )}
    >
      <UnitSummary unit={unit} health={health}>
        {!bare && unit.openEvents > 0 ? (
          <span
            role="img"
            aria-label={m.monitoring_tip_open_tasks({ count: unit.openEvents })}
            title={m.monitoring_tip_open_tasks({ count: unit.openEvents })}
          >
            <Badge tone="warning">
              <ClipStack className="size-3" />
              {unit.openEvents}
            </Badge>
          </span>
        ) : null}
      </UnitSummary>
    </button>
  );
}

/** The box a unit's line sits in: a row of the list, and the head of the unit's card. */
export const UNIT_LINE = 'flex items-start gap-2.5 px-4 py-2';

/** A unit as the list shows it: the vehicle in its state, name and plate, speed and address, and
 *  at the right what the place showing it adds. Without `line`, the plate, speed and address are
 *  left to a place that says them on its own: the card, where the plate is a chip to pick. */
export function UnitSummary({
  unit,
  line = true,
  dot = false,
  health = false,
  children,
}: {
  unit: Unit;
  line?: boolean;
  /** The second line is the camera's health instead of speed and address. */
  health?: boolean;
  /** The camera's line as a dot on the vehicle, rather than the vehicle faded. */
  dot?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      <UnitVehicle unit={unit} camera={!dot} dot={dot} status />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate text-body font-medium">{unit.name}</span>
          {line ? (
            <span className="shrink-0 text-caption text-muted-foreground">{unit.plate}</span>
          ) : null}
        </span>
        {line ? (
          <span className="mt-0.5 block truncate text-label text-muted-foreground">
            {health
              ? healthLine(unit)
              : [
                  unit.status === 'moving' ? speed(unit.position.speed) : null,
                  unit.address ?? UNIT_META[unit.status].label,
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">{children}</span>
    </>
  );
}
