// Native driver detail, with read access required for a direct link.
import { DriverDetail } from '@/drivers/DriverDetail';
import { RequireAction } from '@/flows/access';

export default function DriverScreen() {
  return (
    <RequireAction action="drivers.read">
      <DriverDetail />
    </RequireAction>
  );
}
