// The alerts that cover a unit, on its settings tab: every one whose units name it, a group it is
// in, or all units. Each opens in Settings → Alerts.

import type { Alerts } from '@fleetsight/contract';
import { can } from '@/access';
import { type Me, useLoad } from '@/api';
import { TriangleExclamationPoint } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { ActionRow, RowGroup } from '@/components/ui/setting-rows';
import { scopeIds, useUnitGroups } from '@/domain/unitGroups';
import { rememberReturn } from '@/lib/back';
import { m } from '@/paraglide/messages.js';
import { conditionText } from '../settings/Alerts/model';
import { usePlaces } from '../settings/Alerts/zone';
import { templatePath } from '../settings/paths';

export function UnitAlerts({ unitId, me }: { unitId: string; me: Me }) {
  const go = useGo();
  const readable = can(me, 'alerts.read');
  const { data, error, reload } = useLoad<Alerts>(readable ? '/alerts' : null);
  const { groups, error: groupsError, reload: reloadGroups } = useUnitGroups(readable);
  const places = usePlaces().names;
  if (!readable) return null;
  const failure = error ?? groupsError;
  if (failure && (!data || !groups)) {
    return (
      <Card>
        <RowGroup title={m.shell_nav_alerts()}>
          <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
            <Problem error={failure} />
            <Button
              size="sm"
              onClick={() => {
                reload();
                reloadGroups();
              }}
            >
              {m.common_button_try_again()}
            </Button>
          </div>
        </RowGroup>
      </Card>
    );
  }
  if (!data || !groups) {
    return (
      <Card>
        <RowGroup title={m.shell_nav_alerts()}>
          <div className="p-2">
            <Skeleton className="h-10 w-full" />
          </div>
        </RowGroup>
      </Card>
    );
  }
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
                void go(templatePath('alerts', a.id));
              }}
            />
          ))
        )}
      </RowGroup>
    </Card>
  );
}
