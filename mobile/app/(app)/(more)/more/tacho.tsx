// Tachograph due dates, gated so a direct link without tacho.read explains the refusal.
import { RequireAction } from '@/flows/access';
import { TachoDueList } from '@/tacho/TachoDueList';

export default function TachographScreen() {
  return (
    <RequireAction action="tacho.read">
      <TachoDueList />
    </RequireAction>
  );
}
