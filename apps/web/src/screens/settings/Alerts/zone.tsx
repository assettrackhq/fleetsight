// Where a zone trigger or a zone filter holds: the zones and zone groups it names, and whether a
// unit is inside or outside them. The names come from the install's lists, loaded once per panel.

import type { AlertFilter, AlertZone } from '@fleetsight/contract';
import { useMemo } from 'react';
import { useLoad, type Zones } from '@/api';
import { Layers, MapPin } from '@/components/icons';
import { SegmentRow } from '@/components/ui/setting-rows';
import { useZoneGroups } from '@/domain/zoneGroups';
import { m } from '@/paraglide/messages.js';
import type { Places } from './model';
import { ManyRow } from './rows';

type Option = { value: string; label: string };

/** The install's zones and zone groups as options, and every id of both by name. */
export function usePlaces(): {
  zones: Option[];
  groups: Option[];
  names: Places;
  error: string | null;
} {
  const { data, error: noZones } = useLoad<Zones>('/zones');
  const list = data?.zones;
  const { groups: kept, error: noGroups } = useZoneGroups();
  const error = noZones ?? noGroups;
  const places = useMemo(() => {
    const zones = (list ?? []).map((z) => ({ value: z.id, label: z.name }));
    const groups = (kept ?? []).map((g) => ({ value: g.id, label: g.name }));
    return { zones, groups, names: new Map([...zones, ...groups].map((o) => [o.value, o.label])) };
  }, [list, kept]);
  return { ...places, error };
}

export function ZoneRows<T extends AlertZone | Extract<AlertFilter, { kind: 'zone' }>>({
  value,
  onChange,
  disabled,
}: {
  value: T;
  onChange: (next: T) => void;
  disabled: boolean;
}) {
  const { zones, groups } = usePlaces();
  return (
    <>
      <ManyRow
        icon={MapPin}
        label={m.common_term_zones()}
        options={zones}
        value={value.zoneIds}
        onChange={(zoneIds) => onChange({ ...value, zoneIds })}
        disabled={disabled}
      />
      <ManyRow
        icon={Layers}
        label={m.settings_field_zone_groups()}
        options={groups}
        value={value.groupIds}
        onChange={(groupIds) => onChange({ ...value, groupIds })}
        disabled={disabled}
      />
      <SegmentRow
        icon={MapPin}
        label={m.settings_field_where()}
        value={value.inside ? 'inside' : 'outside'}
        onChange={(v) => onChange({ ...value, inside: v === 'inside' })}
        options={[
          { value: 'inside', label: m.settings_select_inside() },
          { value: 'outside', label: m.settings_select_outside() },
        ]}
        disabled={disabled}
      />
    </>
  );
}
