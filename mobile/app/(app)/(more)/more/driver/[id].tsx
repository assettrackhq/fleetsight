// Native driver detail, with read access required for a direct link.
import { useLocalSearchParams } from 'expo-router';
import { DriverDetail } from '@/drivers/DriverDetail';
import { RequireAction } from '@/flows/access';

export default function DriverScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequireAction action="drivers.read">
      <DriverDetail id={id} />
    </RequireAction>
  );
}
