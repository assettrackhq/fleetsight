import type { Driver, DriverAssignment, DriverIdent } from '@/api';
import { Badge } from '@/components/ui/badge';
import { m } from '@/paraglide/messages.js';

export const identKind = (kind: DriverIdent['kind']): string =>
  ({
    tacho_card: m.objects_term_ident_tacho_card(),
    ibutton: m.objects_term_ident_ibutton(),
    rfid: m.objects_term_ident_rfid(),
  })[kind];

export const sourceName = (source: DriverAssignment['source']): string =>
  ({
    manual: m.objects_term_source_manual(),
    tacho: m.objects_term_source_tacho(),
    ident: m.objects_term_source_ident(),
    app: m.objects_term_source_app(),
  })[source];

type Standing = Pick<Driver, 'status' | 'erasedAt'>;

export const statusName = (driver: Standing): string =>
  driver.erasedAt
    ? m.objects_badge_driver_erased()
    : driver.status === 'active'
      ? m.common_badge_active()
      : m.objects_badge_driver_left();

export function DriverStatus({ driver }: { driver: Standing }) {
  return (
    <Badge tone={driver.status === 'active' && !driver.erasedAt ? 'success' : 'neutral'}>
      {statusName(driver)}
    </Badge>
  );
}
