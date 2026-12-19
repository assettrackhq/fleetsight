// What the organization is called and how it reads time, distance and video, one setting per
// row. A change is kept the moment it is made. What the cameras dial into is shown with the units.

import { useMemo } from 'react';
import { can } from '@/access';
import { api, type Settings, type SettingsPatch, useLoad, useSend } from '@/api';
import { brandChanged } from '@/app/brand';
import { Archive, Clock, Ruler, Tag } from '@/components/icons';
import { ContentColumn } from '@/components/layout/ContentContext';
import { FormPage } from '@/components/layout/FormPage';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { FieldRow, PickRow } from '@/components/ui/setting-rows';
import { zoneOptions } from '@/domain/zones';
import { useDistanceUnit } from '@/lib/useDistanceUnit';
import { m } from '@/paraglide/messages.js';
import { SectionHead } from './SectionHead';
import { useMe } from './Shell';

const DISTANCES: { value: Settings['distance']; label: string }[] = [
  { value: 'km', label: m.settings_select_kilometres() },
  { value: 'mi', label: m.settings_select_miles() },
];

const RETENTION = [
  { value: '7', label: m.settings_select_a_week() },
  { value: '30', label: m.settings_select_a_month() },
  { value: '90', label: m.settings_select_three_months() },
  { value: '365', label: m.settings_select_a_year() },
];

export function General() {
  const me = useMe();
  const { data, error: loadError, reload } = useLoad<Settings>('/settings');
  const { send, error } = useSend();

  useDistanceUnit(data?.distance);

  if (!data)
    return (
      <ContentColumn>
        <SectionHead />
        {loadError ? <Problem error={loadError} /> : <Skeleton className="h-64 w-full" />}
      </ContentColumn>
    );

  async function keep(patch: SettingsPatch): Promise<boolean> {
    const saved = await send(() => api.put('/settings', patch), m.common_receipt_saved());
    reload();
    /// The install's name is the brand's name too: the tab title reads it from /brand.
    if (saved !== undefined && patch.installName !== undefined) brandChanged();
    return saved !== undefined;
  }

  return (
    <ContentColumn>
      <SectionHead />
      <Problem error={error} />
      <GeneralForm data={data} mayWrite={can(me, 'settings.write')} keep={keep} />
    </ContentColumn>
  );
}

export function GeneralForm({
  data,
  mayWrite,
  keep,
}: {
  data: Settings;
  mayWrite: boolean;
  keep: (patch: SettingsPatch) => unknown;
}) {
  const zones = useMemo(() => zoneOptions(data.timezone), [data.timezone]);
  // The server takes any number of days, so one outside the presets is offered as it stands.
  const kept = String(data.retentionDays);
  const retention = RETENTION.some((o) => o.value === kept)
    ? RETENTION
    : [
        { value: kept, label: m.settings_select_retention_days({ count: data.retentionDays }) },
      ].concat(RETENTION);

  return (
    <FormPage
      sections={[
        {
          id: 'organization',
          title: m.settings_panel_organization(),
          body: (
            <FieldRow
              icon={Tag}
              label={m.common_term_name()}
              value={data.installName}
              disabled={!mayWrite}
              onCommit={(value) => {
                const installName = value.trim();
                if (installName && installName !== data.installName) return keep({ installName });
                return false;
              }}
            />
          ),
        },
        {
          id: 'units-and-time',
          title: m.settings_panel_units_and_time(),
          body: (
            <>
              <PickRow
                icon={Clock}
                label={m.settings_field_time_zone()}
                options={zones}
                value={data.timezone}
                disabled={!mayWrite}
                onChange={(timezone) => keep({ timezone })}
              />
              <PickRow
                icon={Ruler}
                label={m.common_term_distance()}
                options={DISTANCES}
                value={data.distance}
                disabled={!mayWrite}
                onChange={(distance) => keep({ distance: distance as Settings['distance'] })}
              />
              <PickRow
                icon={Archive}
                label={m.settings_field_keep_video_for()}
                options={retention}
                value={kept}
                disabled={!mayWrite}
                onChange={(v) => keep({ retentionDays: Number(v) })}
              />
            </>
          ),
        },
      ]}
    />
  );
}
