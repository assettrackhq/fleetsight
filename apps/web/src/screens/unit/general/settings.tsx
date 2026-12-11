// Settings → Unit views: the tabs every unit's General shows, set up once for the fleet, read here
// over a unit picked for the purpose.

import { useState } from 'react';
import { type Me, type Units, useLoad } from '@/api';
import { UnitsField } from '@/components/domain/UnitsField';
import { Skeletons } from '@/components/ui/feedback';
import { useSpan } from '@/domain/period';
import { ViewsEditor } from './editor';

export function UnitViewsSettings({ me }: { me: Me }) {
  const when = useSpan();
  const { data: units } = useLoad<Units>('/vehicles');
  const [unitId, setUnitId] = useState<string | null>(null);
  if (!units) return <Skeletons n={3} className="h-40" />;
  const unit = units.vehicles.find((u) => u.id === unitId) ?? units.vehicles[0];
  return (
    <div className="grid gap-3">
      <ViewsEditor
        unit={unit}
        me={me}
        when={when}
        picker={
          <UnitsField
            one
            units={units.vehicles}
            value={{ unitIds: unit ? [unit.id] : [], groupIds: [] }}
            onChange={(next) => setUnitId(next.unitIds[0] ?? null)}
          />
        }
      />
    </div>
  );
}
