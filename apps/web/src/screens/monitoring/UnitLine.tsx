// A unit's line in the list, two rows high and never three: its name and when it last spoke, then
// where it is and the badges chosen for the list. The name's button covers the whole line; every
// badge is its sibling lying over it, so none is nested in another.

import { useId } from 'react';
import type { Sensor, Unit } from '@/api';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { Circle, ClipStack } from '@/components/icons';
import { Link } from '@/components/nav';
import { Badge } from '@/components/ui/badge';
import { UNIT_META } from '@/domain/meta';
import { ago } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { EVENTS, readingFor } from './badges';
import { type Chip, readingText } from './chips';
import { LINE_TARGET } from './target';

/**
 * What fits, by the list's own width (`@container/list`) and not the screen's: two badges at the
 * pane's narrowest, 280px, and the third from 340. A longer value is cut, at more room on a wider
 * list, so the location always keeps a part of the row. The steps are the pane's, so each is less
 * the 2px its border takes from the list.
 */
const FITS = ['flex', 'flex', 'hidden @min-[338px]/list:flex'];
const VALUE = 'max-w-18 @min-[398px]/list:max-w-22 @min-[518px]/list:max-w-28';

export function UnitLine({
  unit,
  chosen,
  marked = false,
  onPick,
  place,
  chips = [],
  sensors,
  onSensor,
}: {
  unit: Unit;
  chosen: boolean;
  /** One of several picked: an accent tint and bar, so the set reads at a glance. */
  marked?: boolean;
  onPick: () => void;
  /** Stands where the location is, such as what is wrong with the camera. */
  place?: string;
  /** The badges chosen for the list, in order, and this unit's readings; undefined while loading. */
  chips?: Chip[];
  sensors?: Sensor[];
  /** The unit with this sensor's chart; null when the unit has no such sensor. */
  onSensor?: (key: string | null) => void;
}) {
  const where = useId();
  const offline = unit.status === 'offline';
  // None open is no badge, and its room goes to the next one.
  const shown = chips.filter((chip) => chip.key !== EVENTS.key || unit.openEvents > 0);
  return (
    <div
      className={cn(
        // 59px high: rows of 20 and 24 with 2 between, 6 above and 7 below with the rule.
        'relative flex gap-2 border-b border-border/60 py-1.5 pr-2 pl-2.5 transition-colors',
        chosen
          ? marked
            ? 'bg-accent/10 shadow-[inset_3px_0_0_var(--accent)]'
            : 'bg-muted'
          : 'hover:bg-muted',
      )}
    >
      <span className="flex h-5 w-6.5 shrink-0 items-center justify-center">
        <UnitVehicle unit={unit} size={26} camera status />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex h-5 items-center gap-2">
          <button
            type="button"
            onClick={onPick}
            aria-current={chosen}
            aria-describedby={where}
            className="min-w-0 flex-1 truncate text-left text-body font-medium outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
          >
            {unit.name}
          </button>
          <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
            {ago(unit.lastSeenAt)}
          </span>
        </div>
        <div className="mt-0.5 flex h-6 items-center gap-1">
          <span id={where} className="min-w-0 flex-1 truncate text-label text-muted-foreground">
            {place ??
              (!unit.address
                ? UNIT_META[unit.status].label
                : offline
                  ? m.monitoring_text_offline_at({ address: unit.address })
                  : unit.address)}
          </span>
          {shown.map((chip, i) =>
            chip.key === EVENTS.key ? (
              <Events key={chip.key} unit={unit} className={FITS[i]} />
            ) : (
              <Reading
                key={chip.key}
                chip={chip}
                sensors={sensors}
                offline={offline}
                onOpen={(key) => onSensor?.(key)}
                className={FITS[i]}
              />
            ),
          )}
        </div>
      </div>
    </div>
  );
}

const TARGET = cn(LINE_TARGET, 'justify-center tabular-nums pointer-coarse:min-w-11');

/** The unit's open tasks, and the way to them. */
function Events({ unit, className }: { unit: Unit; className?: string }) {
  const label = m.monitoring_tip_open_tasks({ count: unit.openEvents });
  return (
    <Link
      to={`/events?unit=${encodeURIComponent(unit.id)}`}
      data-badge
      aria-label={label}
      title={label}
      className={cn(TARGET, className)}
    >
      <Badge tone="accent">
        <ClipStack className="size-3.25" />
        {unit.openEvents}
      </Badge>
    </Link>
  );
}

/**
 * A chosen sensor on this unit; a dash where it has no such sensor or no value for it yet, and no
 * value until the readings are in. Only the danger colour is drawn, and never on an offline unit:
 * its value is an old one, and must not be taken for an alarm that is on now.
 */
function Reading({
  chip,
  sensors,
  offline,
  onOpen,
  className,
}: {
  chip: Chip;
  sensors: Sensor[] | undefined;
  offline: boolean;
  onOpen: (key: string | null) => void;
  className?: string;
}) {
  const reading = readingFor(sensors, chip.key);
  const value = reading?.at ? readingText(reading) : sensors ? '–' : '';
  const alarm = Boolean(reading?.at) && reading?.tone === 'red' && !offline;
  const label = value ? `${chip.label}: ${value}` : chip.label;
  const Icon = chip.icon ?? Circle;
  return (
    <button
      type="button"
      data-badge
      // Until the readings are in, which chart it opens is not known.
      disabled={!sensors}
      onClick={() => onOpen(reading?.key ?? null)}
      aria-label={label}
      title={label}
      className={cn(TARGET, VALUE, className)}
    >
      <Badge
        tone={alarm ? 'danger' : 'neutral'}
        // Over the grey of a chosen line the chip's own grey would not show.
        className={cn(
          'min-w-0',
          !alarm && 'bg-foreground/[0.06] font-normal',
          !alarm && !offline && 'text-foreground',
        )}
      >
        <Icon className={cn('size-3.25 shrink-0', !alarm && 'text-muted-foreground')} />
        <span className="truncate">{value}</span>
      </Badge>
    </button>
  );
}
