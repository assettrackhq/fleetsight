import { m } from '@/paraglide/messages.js';
import { knowsOrganizationZone, organizationZoneName, readerZoneName } from '@/readerZone';

/** Names the organization's zone beside days and hours kept in it, for a reader whose own differs. */
export function OrganizationZone() {
  const zone = organizationZoneName();
  if (knowsOrganizationZone() && zone === readerZoneName()) return null;
  return (
    <p className="text-label text-muted-foreground">{m.common_text_organization_zone({ zone })}</p>
  );
}
