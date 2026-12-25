import { useLocalSearchParams } from 'expo-router';
import Confirm from '@/account/Confirm';

export default function ConfirmRoute() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  return <Confirm initialToken={token ?? ''} />;
}
