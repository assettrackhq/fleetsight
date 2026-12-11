// What the install treats as work. Intake decides which events become cards on the board and who
// gets them first; everything else is kept, unseen, for search and reports. A person's own
// notifications narrow this further and can never widen it.

import { LEVEL_FLOOR, LEVELS, type Level } from '@fleetsight-core/contract';
import { can } from '@/access';
import { api, type People, type Settings, useLoad, useSend } from '@/api';
import { ListChecks, ListFilter, Tag, UserRound } from '@/components/icons';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { PickManyRow, PickRow, RowSection } from '@/components/ui/setting-rows';
import { eventName, LEVEL_META } from '@/domain/meta';
import { m } from '@/paraglide/messages.js';
import { useMe } from './Shell';

type Intake = Settings['intake'];

/// The floors as a bar. A bar saved between two of them is shown as itself, as on Notifications.
function bars(min: number) {
  const named = LEVELS.map((level) => ({
    value: String(LEVEL_FLOOR[level]),
    label:
      level === 'low'
        ? m.settings_select_everything()
        : m.settings_select_level_and_up({ level: LEVEL_META[level].label }),
  }));
  return named.some((bar) => bar.value === String(min))
    ? named
    : [...named, { value: String(min), label: m.settings_select_severity_and_up({ level: min }) }];
}

const CAMERA = '';
const PINS = [
  { value: CAMERA, label: m.settings_select_as_camera_says() },
  ...LEVELS.map((level) => ({ value: level, label: LEVEL_META[level].label })),
];

export function AlertsSettings() {
  const me = useMe();
  const mayWrite = can(me, 'settings.write');
  const { data, reload } = useLoad<Settings>('/settings');
  const { data: people } = useLoad<People>('/users');
  const { send, error } = useSend();

  if (!data) return <Skeleton className="h-64 w-full" />;
  const intake = data.intake;

  /// The intake block is written whole: the patch replaces it, so every field rides along.
  async function keep(change: Partial<Intake>) {
    await send(
      () => api.put('/settings', { intake: { ...intake, ...change } }),
      m.common_receipt_saved(),
    );
    reload();
  }

  function pin(type: string, level: string) {
    const { [type]: _, ...rest } = intake.levels;
    void keep({ levels: level === CAMERA ? rest : { ...rest, [type]: level as Level } });
  }

  const assignees = [
    { value: '', label: m.common_badge_none() },
    ...(people?.users ?? []).map((one) => ({ value: one.id, label: one.name })),
  ];

  return (
    <>
      <Problem error={error} />
      <RowSection
        title={m.settings_panel_intake()}
        lead={
          <p className="px-4 pt-1 pb-2 text-label text-muted-foreground">
            {m.settings_text_intake_lead()}
          </p>
        }
      >
        <PickManyRow
          icon={ListChecks}
          label={m.settings_field_event_types()}
          options={data.eventTypes.map((type) => ({ value: type, label: eventName(type) }))}
          value={intake.types}
          onChange={(types) => void keep({ types })}
        />
        <PickRow
          icon={ListFilter}
          label={m.settings_field_card_from()}
          options={bars(intake.minSeverity)}
          value={String(intake.minSeverity)}
          onChange={(bar) => void keep({ minSeverity: Number(bar) })}
          disabled={!mayWrite}
        />
        <PickRow
          icon={UserRound}
          label={m.settings_field_first_assignee()}
          options={assignees}
          value={intake.defaultAssigneeId ?? ''}
          onChange={(id) => void keep({ defaultAssigneeId: id || null })}
          disabled={!mayWrite || !people}
        />
      </RowSection>
      <RowSection
        title={m.settings_panel_levels_by_type()}
        lead={
          <p className="px-4 pt-1 pb-2 text-label text-muted-foreground">
            {m.settings_text_levels_lead()}
          </p>
        }
      >
        {data.eventTypes.map((type) => (
          <PickRow
            key={type}
            icon={Tag}
            label={eventName(type)}
            options={PINS}
            value={intake.levels[type] ?? CAMERA}
            onChange={(level) => pin(type, level)}
            disabled={!mayWrite}
          />
        ))}
      </RowSection>
    </>
  );
}
