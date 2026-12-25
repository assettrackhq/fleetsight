import type { Choice } from '@/ui';
import type { Driver, DriverAssignment, DriverIdent, DriverListQuery } from '@/api/schema';

export const IDENT_KINDS: Record<DriverIdent['kind'], string> = {
  tacho_card: 'Tachograph card',
  ibutton: 'iButton',
  rfid: 'RFID',
};

export const IDENT_KIND_CHOICES: Choice<DriverIdent['kind']>[] = [
  { value: 'tacho_card', label: IDENT_KINDS.tacho_card },
  { value: 'ibutton', label: IDENT_KINDS.ibutton },
  { value: 'rfid', label: IDENT_KINDS.rfid },
];

export const STATUS_LABELS: Record<Driver['status'], string> = {
  active: 'Active',
  left: 'Left',
};

export const SOURCE_LABELS: Record<DriverAssignment['source'], string> = {
  manual: 'Manual',
  tacho: 'Tachograph',
  ident: 'Identifier',
  app: 'App',
};

export type StatusFilter = 'all' | NonNullable<DriverListQuery['status']>;

export const STATUS_FILTERS: Choice<StatusFilter>[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'left', label: 'Left' },
];

export const driverListQuery = (
  q: string | undefined,
  status: StatusFilter,
  page: number,
  pageSize: number,
): DriverListQuery => ({
  ...(q ? { q } : {}),
  ...(status === 'all' ? {} : { status }),
  page: String(page),
  pageSize: String(pageSize),
});

export const assignmentRange = (
  row: DriverAssignment,
  show: (iso: string) => string,
): string => `${show(row.beganAt)} – ${row.endedAt ? show(row.endedAt) : 'Now'}`;
