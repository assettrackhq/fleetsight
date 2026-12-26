// One tachograph download due date, shared by vehicle units and driver cards.
import { useLocalSearchParams } from 'expo-router';
import { RequireAction } from '@/flows/access';
import { TachoDueDetail } from '@/tacho/TachoDueDetail';

export default function TachoDueScreen() {
  const { subject, id } = useLocalSearchParams<{ subject: string; id: string }>();
  return (
    <RequireAction action="tacho.read">
      <TachoDueDetail subject={subject ?? ''} id={id ?? ''} />
    </RequireAction>
  );
}
