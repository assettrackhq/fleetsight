import type { ReactNode } from 'react';
import { ArrowUpRight, type Icon } from '@/components/icons';
import { Link } from '@/components/nav';
import { m } from '@/paraglide/messages.js';
import { UnitVehicle } from './vehicle-icon';

/** What a pane shows and on which unit, as one line: icon, name, a dot, the unit as a link. */
export function PaneTitle({
  icon: Icon,
  name,
  unit,
}: {
  icon?: Icon | null;
  name: ReactNode;
  /** `to` is null when the camera is on no unit: the name is then plain text. */
  unit: { name: string; to: string | null; id?: string | null };
}) {
  return (
    // One row of one size: the name, a dot, the unit, all centred on the same line.
    <span className="flex min-w-0 items-center gap-1.5 leading-5">
      {Icon ? <Icon className="size-4 shrink-0 text-muted-foreground" /> : null}
      {name}
      <span aria-hidden className="font-normal text-muted-foreground">
        ·
      </span>
      <UnitVehicle id={unit.id} size={16} />
      {unit.to ? (
        <Link
          to={unit.to}
          title={m.parts_tip_open_unit()}
          className="inline-flex shrink-0 items-center gap-0.5 font-medium text-accent hover:underline"
        >
          {unit.name}
          <ArrowUpRight className="size-3.5" />
        </Link>
      ) : (
        unit.name
      )}
    </span>
  );
}
