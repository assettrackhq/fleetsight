// A unit's own settings, on the unit's page: the same rows as the unit's panel in Settings, each
// kept the moment it changes, and its sensors beside them. A channel off is a privacy switch: it is
// neither watched nor pulled.

import { can } from '@/access';
import { api, type Me, type Unit, type UnitPatch, useSend } from '@/api';
import { UnitRows } from '@/components/domain/UnitRows';
import { Card } from '@/components/ui/card';
import { Problem } from '@/components/ui/notice';
import { groupsOf, useUnitGroups } from '@/domain/unitGroups';
import { m } from '@/paraglide/messages.js';
import { UnitAlerts } from './alerts';
import { SensorsSection } from './sensors/list';

export function UnitSettings({ unit, me, onSaved }: { unit: Unit; me: Me; onSaved: () => void }) {
  const may = can(me, 'settings.write');
  const { send, error } = useSend();
  const mine = groupsOf(unit.id, useUnitGroups().groups ?? []).map((g) => g.name);

  async function update(patch: UnitPatch) {
    await send(() => api.patch(`/vehicles/${unit.id}`, patch), m.common_receipt_saved());
    onSaved();
  }

  return (
    <>
      <Problem error={error} />
      <SensorsSection unit={unit} mayWrite={can(me, 'sensors.write')}>
        <div className="grid gap-3">
          <Card>
            <UnitRows
              unit={unit}
              groups={mine}
              mayWrite={may}
              named
              onUpdate={(patch) => void update(patch)}
            />
          </Card>
          <UnitAlerts unitId={unit.id} me={me} />
        </div>
      </SensorsSection>
    </>
  );
}
