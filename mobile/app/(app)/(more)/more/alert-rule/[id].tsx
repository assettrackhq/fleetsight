// One alert rule behind the same alerts.read guard as its list.
import { useLocalSearchParams } from 'expo-router';
import { RequireAction } from '@/flows/access';
import { AlertRuleDetail } from '@/provenance/AlertRuleDetail';

export default function AlertRuleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequireAction action="alerts.read">
      <AlertRuleDetail id={id} />
    </RequireAction>
  );
}
