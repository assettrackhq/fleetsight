// The alerts that cover a unit, on its settings tab: every one whose units name it, a group it is
// in, or all units. Each opens in Settings → Alerts.

import type { Alerts } from '@fleetsight-core/contract';
import { can } from '@/access';
import { type Me, useLoad } from '@/api';
import { TriangleExclamationPoint } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Card } from '@/components/ui/card';
import { ActionRow, RowGroup } from '@/components/ui/setting-rows';
import { scopeIds, useUnitGroups } from '@/domain/unitGroups';
import { rememberReturn } from '@/lib/back';
import { m } from '@/paraglide/messages.js';
import { conditionText } from '../settings/Alerts/model';
import { usePlaces } from '../settings/Alerts/zone';

export function UnitAlerts({ unitId, me }: { unitId: string; me: Me }) {
  const go = useGo();
  const readable = can(me, 'alerts.read');
  const { data } = useLoad<Alerts>(readable ? '/alerts' : null);
  const { groups } = useUnitGroups(readable);
  const places = usePlaces().names;
  if (!data || !groups) return null;
  const covering = data.alerts.filter((a) => {
    const ids = scopeIds(a.units.unitIds, a.units.groupIds, groups);
    return ids === null || ids.includes(unitId);
  });
  return (
    <Card>
      <RowGroup title={m.shell_nav_alerts()}>
        {covering.length === 0 ? (
          <p className="px-2 py-1.5 text-label text-muted-foreground">{m.unit_empty_no_alerts()}</p>
        ) : (
          covering.map((a) => (
            <ActionRow
              key={a.id}
              icon={TriangleExclamationPoint}
              label={a.name}
              value={
                a.enabled
                  ? conditionText(a.trigger, a.timing, a.edges, places)
                  : m.common_badge_off()
              }
              onClick={() => {
                rememberReturn();
                void go(`/settings/alerts?open=${encodeURIComponent(a.id)}`);
              }}
            />
          ))
        )}
      </RowGroup>
    </Card>
  );
}
