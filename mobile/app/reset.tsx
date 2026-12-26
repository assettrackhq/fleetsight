import { useLocalSearchParams } from 'expo-router';
import Reset from '@/account/Reset';

export default function ResetRoute() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  return <Reset initialToken={token ?? ''} />;
}
