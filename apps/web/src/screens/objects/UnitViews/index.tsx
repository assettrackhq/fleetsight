// Objects → Units → Views: every view of a unit's General, whichever units it is for, read here
// over a unit picked for the purpose.

import { type Me, type Units, useLoad } from '@/api';
import { UnitsField } from '@/components/domain/UnitsField';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { useSpan } from '@/domain/period';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { ViewsEditor } from '@/screens/unit/general/editor';

export function UnitViewsSettings({ me }: { me: Me }) {
  const when = useSpan();
  const { params, set } = useUrlFilters();
  const { data: units, error } = useLoad<Units>('/vehicles');
  if (!units) return error ? <Problem error={error} /> : <Skeletons n={3} className="h-40" />;
  const first = units.vehicles[0];
  const unit = units.vehicles.find((u) => u.id === params.get('unit')) ?? first;
  if (!unit) return <EmptyState title={m.common_empty_no_units()} />;
  return (
    <div className="grid grid-cols-1 gap-3">
      <Problem error={error} />
      <ViewsEditor
        unit={unit}
        fleet={units.vehicles}
        me={me}
        when={when}
        picker={
          <UnitsField
            one
            units={units.vehicles}
            value={{ unitIds: [unit.id], groupIds: [] }}
            onChange={(next) => {
              const picked = next.unitIds[0] ?? null;
              set('unit', picked === first?.id ? null : picked);
            }}
          />
        }
      />
    </div>
  );
}
