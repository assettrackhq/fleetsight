// How a zone reads in a list: its colour beside its name, and its kind by name.
import type { Zone } from '@/api';
import type { ZoneKind } from '@/domain/geofence';
import { m } from '@/paraglide/messages.js';

export const kindName = (kind: ZoneKind) =>
  kind === 'circle'
    ? m.objects_term_circle()
    : kind === 'line'
      ? m.objects_term_line()
      : m.objects_term_polygon();

export function ZoneName({ zone }: { zone: Pick<Zone, 'name' | 'colour'> }) {
  return (
    <span className="flex items-center gap-2 font-medium">
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: zone.colour }} />
      {zone.name}
    </span>
  );
}
