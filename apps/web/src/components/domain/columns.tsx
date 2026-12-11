// The columns every list shares, so the same thing has the same name, place and look in each:
// Time, Unit, Type, then what is particular to the list, then Status and User.
import type { ReactNode } from 'react';
import type { Column } from '@/components/ui/table';
import { at } from '@/format';
import { m } from '@/paraglide/messages.js';
import { UnitVehicle } from './vehicle-icon';

/** `show` is `dayAt` where the list is grouped by month and its heading already gives the year. */
export function timeColumn<T>(when: (row: T) => string, show = at): Column<T> {
  return {
    key: 'time',
    header: m.common_term_time(),
    fixed: true,
    cell: (row) => <span className="tabular-nums whitespace-nowrap">{show(when(row))}</span>,
  };
}

export function unitColumn<T>(name: (row: T) => string, id?: (row: T) => string | null): Column<T> {
  return {
    key: 'unit',
    header: m.common_term_unit(),
    cell: (row) => (
      <span className="flex items-center gap-1.5">
        <UnitVehicle id={id?.(row)} size={16} />
        {name(row)}
      </span>
    ),
  };
}

export function typeColumn<T>(what: (row: T) => ReactNode): Column<T> {
  return { key: 'type', header: m.common_term_type(), cell: what };
}

export function addressColumn<T>(where: (row: T) => string | null): Column<T> {
  return {
    key: 'address',
    header: m.common_term_address(),
    hide: 'md',
    className: 'max-w-64 truncate',
    // Muted in the cell, not the column: the column's class would grey its header too.
    cell: (row) => <span className="text-muted-foreground">{where(row) ?? '—'}</span>,
  };
}

export function detailsColumn<T>(details: (row: T) => ReactNode): Column<T> {
  return {
    key: 'details',
    header: m.common_term_details(),
    hide: 'md',
    cell: (row) => <span className="text-muted-foreground">{details(row)}</span>,
  };
}

export function stateColumn<T>(state: (row: T) => ReactNode): Column<T> {
  return { key: 'state', header: m.common_term_status(), cell: state };
}

export function byColumn<T>(who: (row: T) => ReactNode): Column<T> {
  return {
    key: 'by',
    header: m.common_term_user(),
    hide: 'lg',
    cell: (row) => <span className="text-muted-foreground">{who(row) ?? '—'}</span>,
  };
}
