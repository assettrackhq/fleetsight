// The toolbar: which units play, and the three acts on the focused one at the clock's second.

import { can } from '@/access';
import type { Me, Unit } from '@/api';
import { UnitsField } from '@/components/domain/UnitsField';
import { Camera, Download, MonitorPlay } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { hasCamera } from '@/domain/camera';
import { useUnitGroups } from '@/domain/unitGroups';
import { m } from '@/paraglide/messages.js';

/** The address holds unit ids only, so groups filter the list and are not picked as such. */
export function ReplayUnits({
  units,
  unitIds,
  onChange,
}: {
  units: Unit[];
  unitIds: string[];
  onChange: (unitIds: string[]) => void;
}) {
  const { groups, error: groupsError, reload: reloadGroups } = useUnitGroups();
  return (
    <UnitsField
      units={units}
      groups={groups ?? []}
      pickGroups={false}
      groupsError={groupsError}
      onRetryGroups={reloadGroups}
      value={{ unitIds, groupIds: [] }}
      onChange={(next) => onChange(next.unitIds)}
    />
  );
}

export function UnitActs({
  me,
  unit,
  online,
  channelOn,
  watching,
  onPhoto,
  onWatch,
  onFootage,
}: {
  me: Me;
  unit: Unit | null;
  /** The camera answers now: stills and the card need it, a footage request is queued without. */
  online: boolean;
  /** One of its camera's channels is switched on. */
  channelOn: boolean;
  /** Its card plays now: a still is a playback order of its own and would replace it. */
  watching: boolean;
  onPhoto: () => void;
  onWatch: () => void;
  onFootage: () => void;
}) {
  if (unit && !hasCamera(unit)) return null;
  const live = unit !== null && channelOn && online;
  const mayAsk = can(me, 'sd.request') && can(me, 'card.write');
  return (
    <div className="flex items-center gap-1">
      <Button disabled={!live || watching} onClick={onPhoto}>
        <Camera className="size-4" />
        {m.common_term_photo()}
      </Button>
      <Button disabled={!live} onClick={onWatch}>
        <MonitorPlay className="size-4" />
        {m.monitoring_button_watch()}
      </Button>
      <Button disabled={unit === null || !channelOn || !mayAsk} onClick={onFootage}>
        <Download className="size-4" />
        {m.unit_button_request_footage()}
      </Button>
    </div>
  );
}
