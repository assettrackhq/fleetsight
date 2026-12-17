// Where this person's alarms reach them. Theirs, not the install's: every switch takes effect as
// it is picked and there is no Save button. The install's alerts apply first — nothing no alert
// carded reaches anybody, whatever is asked for here.

import { EVENT_TYPES, LEVEL_FLOOR, LEVELS, type Post, type Settings } from '@fleetsight/contract';
import { useState } from 'react';
import { useLoad } from '@/api';
import {
  askToNotify,
  isPlainNotifying,
  notifyPermission,
  resetNotifying,
  setNotifying,
  useNotifying,
} from '@/app/notifying';
import { pushSupported, startPush, stopPush, usePushing } from '@/app/push';
import { Check, Layers, ListChecks, ListFilter, Mail, Monitor } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  ActionRow,
  PickManyRow,
  PickRow,
  RowSection,
  SwitchRow,
  ValueRow,
} from '@/components/ui/setting-rows';
import { eventName, LEVEL_META } from '@/domain/meta';
import { useUnitGroups } from '@/domain/unitGroups';
import { m } from '@/paraglide/messages.js';
import { MutesSection } from './notifying/mutes';
import { QuietRow } from './notifying/quiet';

const POSTS = [
  { value: 'off', label: m.common_badge_none() },
  { value: 'digest', label: m.settings_select_digest() },
  { value: 'urgent', label: m.settings_select_at_once() },
];

/// The named levels' floors. A bar saved between two floors before levels had names is shown as
/// itself, so opening the screen never changes what somebody hears.
function bars(atLeast: number) {
  const named = LEVELS.map((level) => ({
    value: String(LEVEL_FLOOR[level]),
    label:
      level === 'low'
        ? m.settings_select_everything_on_board()
        : m.settings_select_level_and_up({ level: LEVEL_META[level].label }),
  }));
  return named.some((bar) => bar.value === String(atLeast))
    ? named
    : [
        ...named,
        { value: String(atLeast), label: m.settings_select_severity_and_up({ level: atLeast }) },
      ];
}

async function setDesktop(on: boolean) {
  setNotifying({ desktop: on });
  if (!on) return stopPush().catch(() => {});
  if (notifyPermission() === 'default') await askToNotify();
  if (notifyPermission() === 'granted' && pushSupported()) await startPush().catch(() => {});
}

export function NotificationSettings() {
  const want = useNotifying();
  const permission = notifyPermission();
  // The browser's answer changes nothing the screen subscribes to.
  const [, redraw] = useState(0);
  const desktop = (on: boolean) => void setDesktop(on).then(() => redraw((n) => n + 1));
  const pushing = usePushing();
  const { data: settings } = useLoad<Settings>('/settings');
  const { groups } = useUnitGroups();

  return (
    <div className="grid gap-4">
      <RowSection
        title={m.common_term_notifications()}
        action={
          isPlainNotifying() ? undefined : (
            <Button variant="ghost" size="sm" onClick={() => resetNotifying()}>
              {m.settings_button_reset()}
            </Button>
          )
        }
      >
        {permission === 'denied' ? (
          <>
            <ValueRow
              icon={Monitor}
              label={m.settings_field_in_this_browser()}
              value={m.settings_badge_blocked()}
            />
            <p className="px-4 pb-2 text-label text-muted-foreground">
              {m.settings_text_notifications_blocked()}
            </p>
          </>
        ) : (
          <SwitchRow
            icon={Monitor}
            label={m.settings_field_in_this_browser()}
            checked={want.desktop}
            onChange={desktop}
          />
        )}
        {want.desktop &&
        permission !== 'denied' &&
        (permission === 'default' || (!pushing && pushSupported())) ? (
          <ActionRow
            icon={Check}
            label={
              permission === 'default'
                ? m.settings_button_allow_in_browser()
                : m.settings_button_push_closed_tab()
            }
            onClick={() => desktop(true)}
          />
        ) : null}
        <PickRow
          icon={Mail}
          label={m.settings_field_by_email()}
          options={POSTS}
          value={want.mail}
          onChange={(mail) => setNotifying({ mail: mail as Post })}
        />
        {settings && !settings.mail.configured && want.mail !== 'off' ? (
          <p className="px-4 pb-2 text-label text-muted-foreground">
            {m.settings_text_mail_not_set_up()}
          </p>
        ) : null}
      </RowSection>

      <RowSection title={m.settings_panel_what_reaches_you()}>
        <PickRow
          icon={ListFilter}
          label={m.settings_field_only_from()}
          options={bars(want.atLeast)}
          value={String(want.atLeast)}
          onChange={(bar) => setNotifying({ atLeast: Number(bar) })}
        />
        <PickManyRow
          icon={ListChecks}
          label={m.settings_field_event_types()}
          options={(settings?.eventTypes ?? EVENT_TYPES).map((type) => ({
            value: type,
            label: eventName(type),
          }))}
          value={want.types}
          onChange={(types) => setNotifying({ types })}
        />
        <PickManyRow
          icon={Layers}
          label={m.settings_field_unit_groups()}
          options={[
            ...(groups ?? []).map((group) => ({ value: group.id, label: group.name })),
            // A deleted group still narrows what is heard until it is unticked.
            ...(groups
              ? want.groups.filter((id) => !groups.some((group) => group.id === id))
              : []
            ).map((id) => ({ value: id, label: m.settings_select_deleted_group() })),
          ]}
          value={want.groups}
          onChange={(picked) => setNotifying({ groups: picked })}
        />
        <QuietRow quiet={want.quiet} onChange={(quiet) => setNotifying({ quiet })} />
      </RowSection>

      <MutesSection mutes={want.mutes} />
    </div>
  );
}
