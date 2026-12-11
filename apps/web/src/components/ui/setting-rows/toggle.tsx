// The two rows whose control sits in the row itself rather than in a menu: a switch for on or off,
// and a segmented control for a choice of two to four short options.

import { cn } from '@/lib/cn';
import { SwitchTrack } from '../field';
import { type Segment, Segmented } from '../tabs';
import { Head, type Icon, useRowClass } from './base';

/** On or off; the whole row is the switch. */
export function SwitchRow({
  icon,
  label,
  checked,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        useRowClass(),
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        'has-focus-visible:bg-muted',
      )}
    >
      <input
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <Head icon={icon} label={label} />
      <SwitchTrack checked={checked} className="ml-auto" />
    </label>
  );
}

/** A few short options, every one in sight and one click away. */
export function SegmentRow<T extends string>({
  icon,
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  icon: Icon;
  label: string;
  options: Segment<T>[];
  value: T;
  onChange: (next: T) => void;
  disabled?: boolean;
}) {
  return (
    // A fieldset, so `disabled` reaches every button in it without the segments knowing.
    <fieldset
      aria-label={label}
      disabled={disabled}
      className={cn(useRowClass(), 'm-0 min-w-0 border-0 hover:bg-transparent disabled:opacity-50')}
    >
      <Head icon={icon} label={label} />
      <Segmented className="ml-auto h-7" value={value} onChange={onChange} options={options} />
    </fieldset>
  );
}
