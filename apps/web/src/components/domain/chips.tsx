// The chips a story and an event share, so both panes say when and with what in one way, and the
// groups and zones a unit is in.

import type { Unit } from '@/api';
import { CalendarDays, Clock, Video } from '@/components/icons';
import { Link } from '@/components/nav';
import { InfoChip as Chip, PRESSABLE_CHIP } from '@/components/ui/chip';
import { clock, clockExact, dayShort, dayTitle } from '@/format';
import { m } from '@/paraglide/messages.js';

/** The day and the clock, a range when it has one. A card says the minute, a pane the second. */
export function WhenChips({
  from,
  to = from,
  compact = false,
}: {
  from: string;
  to?: string;
  compact?: boolean;
}) {
  const time = compact ? clock : clockExact;
  return (
    <>
      <Chip title={dayTitle(from)}>
        <CalendarDays /> {compact ? dayShort(from) : dayTitle(from)}
      </Chip>
      <Chip title={from === to ? clockExact(from) : `${clockExact(from)} – ${clockExact(to)}`}>
        <Clock /> {time(from) === time(to) ? time(from) : `${time(from)}–${time(to)}`}
      </Chip>
    </>
  );
}

/** How many cameras; their names are in the tooltip. */
export function CameraChip({ names, title }: { names: string[]; title?: string }) {
  return (
    <Chip title={title ?? names.join(', ')}>
      <Video /> {names.length}
    </Chip>
  );
}

/** The groups a unit is in, one quiet chip each. */
export function GroupChips({ groups }: { groups: { id: string; name: string }[] }) {
  return (
    <span className="flex gap-1">
      {groups.map((one) => (
        <Chip key={one.id} title={m.parts_tip_in_group({ name: one.name })}>
          {one.name}
        </Chip>
      ))}
    </span>
  );
}

/** The zones a unit is in now, a chip each in its colour; a click opens the zone in Settings. */
export function ZoneChips({ zones }: { zones: Unit['zones'] }) {
  if (zones.length === 0) return '—';
  return (
    <span className="inline-flex flex-wrap justify-end gap-1">
      {zones.map((zone) => (
        <Link
          key={zone.id}
          to={`/settings/zones?zone=${encodeURIComponent(zone.id)}`}
          className={PRESSABLE_CHIP}
        >
          <span className="size-2 rounded-full" style={{ background: zone.colour }} />
          {zone.name}
        </Link>
      ))}
    </span>
  );
}
