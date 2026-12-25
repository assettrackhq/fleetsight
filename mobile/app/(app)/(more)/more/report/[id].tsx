import { useLocalSearchParams } from 'expo-router';
import { ReportDetail } from '../../../../../src/reports/Report';

export default function ReportRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ReportDetail id={id ?? ''} />;
}
