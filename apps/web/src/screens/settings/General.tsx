// What the organization is called and how it reads time and keeps video, one setting per row. A
// change is kept the moment it is made. What the cameras dial into is shown with the units.

import { useMemo, useState } from 'react';
import { can } from '@/access';
import { api, type Settings, type SettingsPatch, useLoad, useSend } from '@/api';
import { brandChanged } from '@/app/brand';
import { Archive, Clock, Tag } from '@/components/icons';
import { ContentColumn } from '@/components/layout/ContentContext';
import { FormPage } from '@/components/layout/FormPage';
import { Skeleton } from '@/components/ui/feedback';
import { Confirm } from '@/components/ui/modal';
import { Problem, RetryProblem } from '@/components/ui/notice';
import { PickRow, TextRow } from '@/components/ui/setting-rows';
import { DAY_MS } from '@/domain/time';
import { zoneOptions } from '@/domain/zones';
import { dayTitle } from '@/format';
import { m } from '@/paraglide/messages.js';
import { OrganizationDelete } from './OrganizationDelete';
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
  const { send, ask, error } = useSend();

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

  async function keepName(installName: string): Promise<unknown> {
    await ask(() => api.put('/settings', { installName }), m.common_receipt_saved());
    reload();
    brandChanged();
    return true;
  }

  return (
    <ContentColumn>
      <SectionHead />
      <Problem error={error} />
      <RetryProblem
        error={problem && m.settings_error_zone_stale({ error: problem })}
        onRetry={refresh}
      />
      <GeneralForm
        data={data}
        mayWrite={can(me, 'settings.write')}
        mayDeleteOrganization={can(me, 'organization.delete')}
        onDelete={(name) => api.del('/settings/organization', { name })}
        keep={keep}
        rename={keepName}
      />
    </ContentColumn>
  );
}

/** The question a shorter period asks before it is saved: from which day back history goes. */
export function RetentionConfirm({
  days,
  onClose,
  onConfirm,
}: {
  days: number | null;
  onClose: () => void;
  onConfirm: (days: number) => void;
}) {
  if (days === null) return null;
  const date = dayTitle(new Date(Date.now() - days * DAY_MS).toISOString());
  return (
    <Confirm
      open
      onClose={onClose}
      onConfirm={() => onConfirm(days)}
      title={m.settings_dialog_retention_title({ date })}
      body={m.settings_dialog_retention_body({ date })}
      verb={m.settings_dialog_retention_confirm()}
      danger
    />
  );
}

export function GeneralForm({
  data,
  mayWrite,
  mayDeleteOrganization = false,
  onDelete,
  keep,
  rename,
}: {
  data: Settings;
  mayWrite: boolean;
  mayDeleteOrganization?: boolean;
  onDelete?: (name: string) => Promise<unknown>;
  /** A picker's write: a refusal stays on the page's error line. */
  keep: (patch: SettingsPatch) => unknown;
  /** The Name dialog's write: a refusal rejects into its dialog. */
  rename: (installName: string) => Promise<unknown>;
}) {
  const [shorter, setShorter] = useState<number | null>(null);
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
            <>
              <TextRow
                icon={Tag}
                label={m.common_term_name()}
                value={data.installName}
                disabled={!mayWrite}
                blank={false}
                onChange={rename}
              />
              {onDelete ? (
                <OrganizationDelete
                  name={data.installName}
                  units={data.unitsLeft}
                  mayDelete={mayDeleteOrganization}
                  onDelete={onDelete}
                />
              ) : null}
            </>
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
              <div className="*:after:hidden">
                <PickRow
                  icon={Archive}
                  label={m.settings_field_keep_video_for()}
                  options={retention}
                  value={kept}
                  disabled={!mayWrite}
                  onChange={(v) => {
                    const days = Number(v);
                    if (days < data.retentionDays) setShorter(days);
                    else if (days > data.retentionDays) keep({ retentionDays: days });
                  }}
                />
                <p className="pb-2 pl-6.5 text-label text-muted-foreground">
                  {m.settings_text_retention_covers()}
                </p>
              </div>
              <RetentionConfirm
                days={shorter}
                onClose={() => setShorter(null)}
                onConfirm={(days) => {
                  setShorter(null);
                  keep({ retentionDays: days });
                }}
              />
            </>
          ),
        },
      ]}
    />
  );
}
