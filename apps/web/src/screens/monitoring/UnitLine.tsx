// A unit's line in the list, two rows high and never three: its name and when it last spoke, then
// where it is, its open tasks, the chosen sensors and its actions. The name's button covers the
// whole line; every other target is its sibling lying over it, so none is nested in another.

import type { SensorTone } from '@routly/contract';
import { type ReactNode, useId, useRef, useState } from 'react';
import type { Sensor, Unit } from '@/api';
import { TONE_TEXT } from '@/components/domain/sensors/look';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { Circle, ClipStack } from '@/components/icons';
import { Link } from '@/components/nav';
import { Badge } from '@/components/ui/badge';
import { MENU_ROW } from '@/components/ui/menu';
import { MenuPop } from '@/components/ui/menu-pop';
import { UNIT_META } from '@/domain/meta';
import { ago, speed } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { type Chip, readingText } from './chips';
import { readingFor } from './lines';
import { LINE_TARGET } from './target';

/**
 * What fits, by the list's own width (`@container/list`) and not the screen's: the pane is 280px at
 * its narrowest, and a second sensor joins at 340, then 400, 460 and 500; at 600 the speed. The
 * steps are the pane's, so each is less the 2px its border takes from the list.
 */
const FITS = [
  'flex',
  'hidden @min-[338px]/list:flex',
  'hidden @min-[398px]/list:flex',
  'hidden @min-[458px]/list:flex',
  'hidden @min-[498px]/list:flex',
];
/** Shown where exactly this many sensors fit, so "+N" counts the ones behind it. */
const FIT_EXACTLY = [
  '@min-[338px]/list:hidden',
  'hidden @min-[338px]/list:inline @min-[398px]/list:hidden',
  'hidden @min-[398px]/list:inline @min-[458px]/list:hidden',
  'hidden @min-[458px]/list:inline @min-[498px]/list:hidden',
];
/** "+N" goes once all of this many fit. */
const ALL_FIT: Record<number, string> = {
  2: '@min-[338px]/list:hidden',
  3: '@min-[398px]/list:hidden',
  4: '@min-[458px]/list:hidden',
  5: '@min-[498px]/list:hidden',
};

type Shown = { chip: Chip; reading?: Sensor; value: string; tone?: SensorTone };

/** "12.6 V" as "12.6V": the slot has no room for the space. */
const tight = (value: string) => value.replace(/^(-?[\d.,]+) (?=\S)/, '$1');

/**
 * A chosen sensor on this unit; a dash where it has no such sensor or no value for it yet, and
 * nothing until the readings are in. An offline unit's value is an old one: it wears no colour, so
 * it is never taken for an alarm that is on now.
 */
function shownOf(chip: Chip, sensors: Sensor[] | undefined, offline: boolean): Shown {
  const reading = readingFor(sensors, chip.key);
  if (!reading?.at) return { chip, reading, value: sensors ? '—' : '' };
  return { chip, reading, value: readingText(reading), tone: offline ? undefined : reading.tone };
}

/** The value as it is drawn, so the button's name holds the text on it. */
const said = ({ chip, value }: Shown) => (value ? `${chip.label}: ${tight(value)}` : chip.label);

export function UnitLine({
  unit,
  chosen,
  marked = false,
  onPick,
  place,
  tasks = true,
  chips = [],
  sensors,
  onSensor,
  actions,
}: {
  unit: Unit;
  chosen: boolean;
  /** One of several picked: an accent tint and bar, so the set reads at a glance. */
  marked?: boolean;
  onPick: () => void;
  /** Stands where the location is, such as what is wrong with the camera. */
  place?: string;
  /** False where the line is only picked from, as on the live wall. */
  tasks?: boolean;
  /** The sensors chosen for the list, in order, and this unit's readings; undefined while loading. */
  chips?: Chip[];
  sensors?: Sensor[];
  /** The unit with this sensor's chart; null when the unit has no such sensor. */
  onSensor?: (key: string | null) => void;
  /** The line's ⚡, or nothing for a person who may do none of it. */
  actions?: ReactNode;
}) {
  const where = useId();
  const offline = unit.status === 'offline';
  const shown = chips.map((chip) => shownOf(chip, sensors, offline));
  const open = (one: Shown) => onSensor?.(one.reading?.key ?? null);
  return (
    <div
      className={cn(
        // 59px high: rows of 20 and 24 with 2 between, 6 above and 7 below with the rule.
        'relative flex gap-2 border-b border-border/60 pt-1.5 pr-2 pb-1.5 pl-2.5 transition-colors',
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
        <div className="mt-0.5 flex h-6 items-center">
          <span id={where} className="min-w-0 flex-1 truncate text-label text-muted-foreground">
            {place ?? (
              <>
                {unit.status === 'moving' ? (
                  <span className="mr-2 hidden tabular-nums @min-[598px]/list:inline">
                    {speed(unit.position.speed)}
                  </span>
                ) : null}
                {offline || !unit.address ? (
                  <span className="mr-2">{UNIT_META[unit.status].label}</span>
                ) : null}
                {unit.address}
              </>
            )}
          </span>
          {tasks ? <Tasks unit={unit} /> : null}
          {shown.map((one, i) => (
            <button
              key={one.chip.key}
              type="button"
              data-line-sensor
              onClick={() => open(one)}
              aria-label={said(one)}
              title={said(one)}
              className={cn(
                LINE_TARGET,
                'w-14 gap-0.5 text-caption tabular-nums',
                FITS[i],
                offline && 'text-muted-foreground',
              )}
            >
              <Glyph chip={one.chip} />
              <span className={cn('truncate', toneText(one))}>{tight(one.value)}</span>
            </button>
          ))}
          {shown.length > 1 ? <More unit={unit} shown={shown} onOpen={open} /> : null}
          {actions}
        </div>
      </div>
    </div>
  );
}

const toneText = ({ tone }: Shown) => (tone ? TONE_TEXT[tone] : undefined);

function Glyph({ chip }: { chip: Chip }) {
  const Icon = chip.icon ?? Circle;
  return <Icon className="size-3.25 shrink-0 text-muted-foreground" />;
}

/** The unit's open tasks; an empty slot at none, so the columns stay in line down the list. */
function Tasks({ unit }: { unit: Unit }) {
  const count = unit.openEvents;
  const slot = 'w-10 justify-center pointer-coarse:w-11';
  if (count === 0) return <span className={cn('shrink-0', slot)} />;
  const label = m.monitoring_tip_open_tasks({ count });
  return (
    <Link
      to={`/events?unit=${encodeURIComponent(unit.id)}`}
      aria-label={label}
      title={label}
      className={cn(LINE_TARGET, slot)}
    >
      <Badge tone="warning">
        <ClipStack className="size-3" />
        {count > 9 ? '9+' : count}
      </Badge>
    </Link>
  );
}

/** "+N": the chosen sensors this width has no room for, with their names; red over a red one. */
function More({
  unit,
  shown,
  onOpen,
}: {
  unit: Unit;
  shown: Shown[];
  onOpen: (one: Shown) => void;
}) {
  const [fits, setFits] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // CSS decides what fits, so opening asks the line which of its sensors are drawn.
  const toggle = (open: boolean) => {
    const line = button.current?.parentElement;
    const slots = [...(line?.querySelectorAll<HTMLElement>('[data-line-sensor]') ?? [])];
    setFits(open ? slots.filter((slot) => slot.offsetParent !== null).length : null);
  };
  return (
    <MenuPop
      open={fits !== null}
      onOpen={toggle}
      title={m.monitoring_title_more_sensors({ name: unit.name })}
      triggerRef={button}
      trigger={
        <button
          type="button"
          className={cn(
            LINE_TARGET,
            'ml-0.5 w-6 justify-center text-caption tabular-nums pointer-coarse:ml-0 pointer-coarse:w-11',
            ALL_FIT[shown.length],
            // Red on the hover's grey is too faint to read, so this one is underlined instead.
            'hover:bg-transparent hover:underline',
          )}
        >
          {shown.slice(1).map((one, i) => {
            const hidden = shown.slice(i + 1);
            const alarms = hidden.filter((h) => h.tone === 'red').length;
            return (
              <span
                key={one.chip.key}
                className={cn(
                  alarms ? 'font-medium text-danger' : 'text-muted-foreground',
                  FIT_EXACTLY[i],
                )}
              >
                <span aria-hidden>+{hidden.length}</span>
                <span className="sr-only">
                  {alarms
                    ? m.monitoring_tip_more_sensors_alarm({ count: hidden.length, alarms })
                    : m.monitoring_tip_more_sensors({ count: hidden.length })}
                </span>
              </span>
            );
          })}
        </button>
      }
    >
      {shown.slice(fits ?? 0).map((one) => (
        <button
          key={one.chip.key}
          type="button"
          onClick={() => {
            setFits(null);
            onOpen(one);
          }}
          className={MENU_ROW}
        >
          <Glyph chip={one.chip} />
          <span className="min-w-0 flex-1 truncate">{one.chip.label}</span>
          <span className={cn('shrink-0 tabular-nums', toneText(one))}>{one.value}</span>
        </button>
      ))}
    </MenuPop>
  );
}
