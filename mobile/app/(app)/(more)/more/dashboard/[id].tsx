import { useLocalSearchParams } from 'expo-router';
import { DashboardDetail } from '../../../../../src/dashboards/Dashboard';

export default function DashboardRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DashboardDetail id={id ?? ''} />;
}
