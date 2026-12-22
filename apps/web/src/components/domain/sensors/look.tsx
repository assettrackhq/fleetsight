// How a sensor reading looks: one glyph per icon name, one colour per tone. The contract names
// both; nothing else in the console maps them.

import type { SensorIcon, SensorTone } from '@routly/contract';
import type { Sensor } from '@/api';
import {
  Battery,
  CameraOff,
  Circle,
  CreditCard,
  DoorClosed,
  Droplet,
  Fuel,
  Gauge,
  HardDrive,
  type Icon,
  KeyRound,
  Lock,
  Milestone,
  Plug,
  Power,
  Signal,
  Snowflake,
  Thermometer,
  Timer,
  Weight,
} from '@/components/icons';
import { sensorText } from '@/domain/measure';
import { ago, at } from '@/format';
import { cn } from '@/lib/cn';

export const SENSOR_GLYPH: Record<SensorIcon, Icon> = {
  thermometer: Thermometer,
  fuel: Fuel,
  gauge: Gauge,
  key: KeyRound,
  door: DoorClosed,
  battery: Battery,
  plug: Plug,
  signal: Signal,
  weight: Weight,
  card: CreditCard,
  droplet: Droplet,
  snowflake: Snowflake,
  lock: Lock,
  power: Power,
  hardDrive: HardDrive,
  cameraOff: CameraOff,
  timer: Timer,
  milestone: Milestone,
  dot: Circle,
};

export const sensorGlyph = (icon: SensorIcon): Icon => SENSOR_GLYPH[icon];

export const TONE_TEXT: Record<SensorTone, string> = {
  neutral: 'text-muted-foreground',
  blue: 'text-info',
  green: 'text-success',
  yellow: 'text-[var(--accent-swatch-amber)]',
  orange: 'text-[var(--accent-swatch-orange)]',
  red: 'text-danger',
  purple: 'text-[var(--accent-swatch-violet)]',
};

export const TONE_DOT: Record<SensorTone, string> = {
  neutral: 'bg-muted-foreground',
  blue: 'bg-info',
  green: 'bg-success',
  yellow: 'bg-[var(--accent-swatch-amber)]',
  orange: 'bg-[var(--accent-swatch-orange)]',
  red: 'bg-danger',
  purple: 'bg-[var(--accent-swatch-violet)]',
};

/**
 * The word a reading says (the server's `value` already carries the unit), the glyph, the time in a
 * hover, and above it the number a state word stands for. A tone colours both; without one the
 * value reads as any other and the glyph stays quiet.
 */
export function SensorValue({ reading }: { reading: Sensor }) {
  const Glyph = sensorGlyph(reading.icon);
  const tone = reading.tone ? TONE_TEXT[reading.tone] : undefined;
  const when = reading.at ? `${at(reading.at)}, ${ago(reading.at)}` : null;
  const value = sensorText(reading.raw, reading.unit, reading.value, reading.type);
  const number = reading.state && reading.state !== value ? value : null;
  const hover = [number, when].filter(Boolean).join('\n') || undefined;
  return (
    <span
      className={cn('inline-flex min-w-0 items-center gap-1.5 align-top', tone)}
      title={hover}
      tabIndex={hover ? 0 : undefined}
    >
      <Glyph className={cn('size-3.5 shrink-0', !tone && 'text-muted-foreground')} />
      <span className="tabular-nums truncate">{reading.state ?? value}</span>
      {hover ? <span className="sr-only">{hover}</span> : null}
    </span>
  );
}
