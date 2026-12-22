import { timeZone } from '@/format';
import { m } from '@/paraglide/messages.js';
import { organizationZone } from '@/readerZone';

/** Names the organization's zone beside days and hours kept in it, for a reader whose own differs. */
export function OrganizationZone() {
  const zone = organizationZone();
  if (zone === timeZone()) return null;
  return (
    <p className="text-label text-muted-foreground">{m.common_text_organization_zone({ zone })}</p>
  );
}
