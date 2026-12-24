// The rows of the actions that reach past the console: a clip or a still pulled off the card around
// the firing, and a webhook.

import { ALERT_CLIP_SIDE_MAX_S, type AlertAction, type Channel } from '@routly/contract';
import { ArrowLeft, ArrowRight, Camera, Clock, Film, Link2 } from '@/components/icons';
import { FieldRow, PickManyRow, PickRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { HookSecretRows } from './hookSecret';
import { channelOptions, type Draft } from './model';
import { NumberRow } from './rows';

type Pulls = Extract<AlertAction, { kind: 'video' | 'image' | 'webhook' }>;
type Video = Extract<AlertAction, { kind: 'video' }>;

export function PullRows({
  action,
  units,
  pick,
  onChange,
  disabled,
}: {
  action: Pulls;
  units: { id: string; channels: Channel[] }[];
  /** The units the alert covers, for the channel names one unit gives. */
  pick: Draft['units'];
  onChange: (next: AlertAction) => void;
  disabled: boolean;
}) {
  if (action.kind === 'webhook')
    return (
      <>
        <FieldRow
          icon={Link2}
          label={m.settings_field_url()}
          mono
          value={action.url ?? ''}
          blank
          onInput={(url) => onChange({ ...action, url })}
          onCommit={(url) => onChange({ ...action, url: url.trim() })}
          disabled={disabled}
        />
        <HookSecretRows key={action.url} url={action.url ?? ''} disabled={disabled} />
      </>
    );
  const channels = (
    <PickManyRow
      icon={Camera}
      label={m.common_term_channels()}
      options={channelOptions(units, pick, action.channels)}
      value={action.channels.map(String)}
      // None is not a choice: the row would read as every channel, and the save refuses it.
      onChange={(next) => next.length && onChange({ ...action, channels: next.map(Number) })}
      disabled={disabled}
    />
  );
  if (action.kind === 'image') return channels;
  const set = (patch: Partial<Video>) => onChange({ ...action, ...patch });
  return (
    <>
      {channels}
      <NumberRow
        icon={ArrowLeft}
        label={m.settings_field_before()}
        value={action.beforeS}
        unit={m.common_term_seconds()}
        onChange={(n) => set({ beforeS: Math.min(Math.round(n ?? 0), ALERT_CLIP_SIDE_MAX_S) })}
        disabled={disabled}
      />
      <NumberRow
        icon={ArrowRight}
        label={m.settings_field_after()}
        value={action.afterS}
        unit={m.common_term_seconds()}
        onChange={(n) => set({ afterS: Math.min(Math.round(n ?? 0), ALERT_CLIP_SIDE_MAX_S) })}
        disabled={disabled}
      />
      <PickRow
        icon={Film}
        label={m.settings_field_quality()}
        value={action.quality}
        onChange={(quality) => set({ quality: quality as Video['quality'] })}
        options={[
          { value: 'sd', label: m.common_term_sd() },
          { value: 'hd', label: m.common_term_hd() },
        ]}
        disabled={disabled}
      />
      <PickRow
        icon={Clock}
        label={m.settings_field_when()}
        value={action.mode}
        onChange={(mode) => set({ mode: mode as Video['mode'] })}
        options={[
          { value: 'now', label: m.settings_select_mode_now() },
          { value: 'when_online', label: m.settings_select_mode_when_online() },
        ]}
        disabled={disabled}
      />
    </>
  );
}
