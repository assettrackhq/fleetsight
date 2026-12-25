// Alert rules need alerts.read even for a direct link; a refused role sees why.
import { RequireAction } from '@/flows/access';
import { AlertRules } from '@/provenance/AlertRules';

export default function AlertRulesScreen() {
  return (
    <RequireAction action="alerts.read">
      <AlertRules />
    </RequireAction>
  );
}
