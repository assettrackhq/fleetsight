// What the organization is called and how it reads time and keeps video, one setting per row. A
// change is kept the moment it is made. What the cameras dial into is shown with the units.

import { useMemo } from 'react';
import { can } from '@/access';
import { api, type Settings, type SettingsPatch, useLoad, useSend } from '@/api';
import { brandChanged } from '@/app/brand';
import { Archive, Clock, Tag } from '@/components/icons';
import { ContentColumn } from '@/components/layout/ContentContext';
import { FormPage } from '@/components/layout/FormPage';
import { Skeleton } from '@/components/ui/feedback';
import { Problem, RetryProblem } from '@/components/ui/notice';
import { FieldRow, PickRow } from '@/components/ui/setting-rows';
import { zoneOptions } from '@/domain/zones';
import { m } from '@/paraglide/messages.js';
import { SectionHead } from './SectionHead';
import { useMe } from './Shell';

const RETENTION = [
  { value: '7', label: m.settings_select_a_week() },
  { value: '30', label: m.settings_select_a_month() },
  { value: '90', label: m.settings_select_three_months() },
  { value: '365', label: m.settings_select_a_year() },
];

/// No zone is named by an empty string.
const UNSET = '';

export function General({
  refresh,
  problem,
}: {
  refresh: () => void;
  /** Why the session could not be read again, while the last try failed. */
  problem: string | null;
}) {
  const me = useMe();
  const { data, error: loadError, reload } = useLoad<Settings>('/settings');
  const { send, error } = useSend();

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
    /// The zone every screen writes its times in comes with the session.
    if (saved !== undefined && patch.timezone !== undefined) refresh();
    return saved !== undefined;
  }

  return (
    <ContentColumn>
      <SectionHead />
      <Problem error={error} />
      <RetryProblem
        error={problem && m.settings_error_zone_stale({ error: problem })}
        onRetry={refresh}
      />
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
  /// Offered only while it is what stands: a zone once picked is changed, never taken back.
  const zones = useMemo(
    () => [
      ...(data.timezoneSet ? [] : [{ value: UNSET, label: m.common_text_not_set() }]),
      ...zoneOptions(data.timezone),
    ],
    [data.timezone, data.timezoneSet],
  );
  // The server takes any number of days, so one outside the presets is offered as it stands.
  const kept = String(data.retentionDays);
  const retention = RETENTION.some((o) => o.value === kept)
    ? RETENTION
    : [
        { value: kept, label: m.settings_select_retention_days({ count: data.retentionDays }) },
      ].concat(RETENTION);

  const zoneRow = (
    <PickRow
      icon={Clock}
      label={m.settings_field_time_zone()}
      options={zones}
      value={data.timezoneSet ? data.timezone : UNSET}
      disabled={!mayWrite}
      onChange={(timezone) => timezone !== UNSET && keep({ timezone })}
    />
  );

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
          id: 'time-and-retention',
          title: m.settings_panel_time_and_retention(),
          body: (
            <>
              {data.timezoneSet ? (
                zoneRow
              ) : (
                /// The row draws its rule at its own foot, which would part it from its note.
                <div className="*:after:hidden">
                  {zoneRow}
                  <p className="pb-2 pl-6.5 text-label text-muted-foreground">
                    {m.settings_text_zone_not_set()}
                  </p>
                </div>
              )}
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
