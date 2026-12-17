// What this install is called and what the cameras dial into, one setting per row as a side
// panel's rows are. A change is kept the moment it is made.
// The wiring block is the first thing a fitter needs, so it sits first and copies on a click.

import { UNIT_PROTOCOLS } from '@fleetsight/contract';
import { useMemo } from 'react';
import { can } from '@/access';
import { api, type Settings, type SettingsPatch, useLoad, useSend } from '@/api';
import { Archive, Clock, Ruler } from '@/components/icons';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { PickRow, RowSection, SegmentRow } from '@/components/ui/setting-rows';
import { zoneOptions } from '@/domain/zones';
import { useDistanceUnit } from '@/lib/useDistanceUnit';
import { m } from '@/paraglide/messages.js';
import { useMe } from './Shell';
import { DialRows } from './Units/connect';

const DISTANCES = [
  { value: 'km' as const, label: m.settings_select_kilometres() },
  { value: 'mi' as const, label: m.settings_select_miles() },
];

const RETENTION = [
  { value: '7', label: m.settings_select_a_week() },
  { value: '30', label: m.settings_select_a_month() },
  { value: '90', label: m.settings_select_three_months() },
  { value: '365', label: m.settings_select_a_year() },
];

export function Install() {
  const me = useMe();
  const { data, error: loadError, reload } = useLoad<Settings>('/settings');
  const { send, error } = useSend();
  const mayWrite = can(me, 'settings.write');
  const zones = useMemo(() => zoneOptions(data?.timezone ?? 'UTC'), [data?.timezone]);

  useDistanceUnit(data?.distance);

  if (!data)
    return loadError ? <Problem error={loadError} /> : <Skeleton className="h-64 w-full" />;

  // The server takes any number of days, so one outside the presets is offered as it stands.
  const kept = String(data.retentionDays);
  const retention = RETENTION.some((o) => o.value === kept)
    ? RETENTION
    : [
        { value: kept, label: m.settings_select_retention_days({ count: data.retentionDays }) },
      ].concat(RETENTION);

  async function keep(patch: SettingsPatch) {
    await send(() => api.put('/settings', patch), m.common_receipt_saved());
    reload();
  }

  return (
    <>
      <Problem error={error} />
      <RowSection title={m.settings_panel_camera_connection()}>
        <DialRows camera={data.camera} protocols={UNIT_PROTOCOLS} />
      </RowSection>
      <RowSection title={m.settings_panel_units_and_time()}>
        <PickRow
          icon={Clock}
          label={m.settings_field_time_zone()}
          options={zones}
          value={data.timezone}
          disabled={!mayWrite}
          onChange={(timezone) => void keep({ timezone })}
        />
        <SegmentRow
          icon={Ruler}
          label={m.common_term_distance()}
          options={DISTANCES}
          value={data.distance}
          disabled={!mayWrite}
          onChange={(distance) => void keep({ distance })}
        />
        <PickRow
          icon={Archive}
          label={m.settings_field_keep_footage_for()}
          options={retention}
          value={kept}
          disabled={!mayWrite}
          onChange={(v) => void keep({ retentionDays: Number(v) })}
        />
      </RowSection>
    </>
  );
}
