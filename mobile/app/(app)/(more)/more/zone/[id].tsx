import { useLocalSearchParams } from 'expo-router';
import { Zone } from '@/zones/Zone';

export default function ZoneRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Zone id={id} />;
}
