// Camera preferences are one write: the ordered channel list and how many channels the unit has.
import { useState } from 'react';
import { Switch } from 'react-native';
import { useSend } from '@/api/hooks';
import type { Channel, Unit } from '@/api/schema';
import { CAMERA_STATUS, cameraHealthLines } from '@/domain/camera';
import { feel } from '@/lib/feel';
import { since } from '@/lib/format';
import { useTheme } from '@/theme';
import { ask, Button, Group, Inset, ListRow, Refusal, RowField } from '@/ui';
import { cameraDraft, chooseCamera, editCamera, saveCamera } from './cameraDraft';

const COUNTS = Array.from({ length: 16 }, (_, at) => at + 1);

export function CameraHealth({ unit }: { unit: Unit }) {
  const status = CAMERA_STATUS[unit.cameraHealth.status];
  const reasons = cameraHealthLines(unit, since);
  return (
    <Group title="Camera health">
      <ListRow title={status.label} icon={status.icon} iconTone={status.tone} chevron={false} />
      {reasons.map(({ reason, text }) => (
        <ListRow
          key={`${reason.code}:${reason.channel ?? 'unit'}`}
          title={text}
          tone="warning"
          chevron={false}
        />
      ))}
    </Group>
  );
}

export function CameraSettings({ unit, canWrite }: { unit: Unit; canWrite: boolean }) {
  const { c } = useTheme();
  const save = useSend('patch', '/v1/vehicles/{id}');
  const [draft, setDraft] = useState(() => cameraDraft(unit));
  const { count, channels } = draft;
  const [answeredChannels, setAnsweredChannels] = useState<Channel[] | null>(null);
  // The PATCH answers no derived cameraHealth; its channel names still explain the retained health.
  const shown: Unit = { ...unit, channels: answeredChannels ?? unit.channels };

  const change = (at: number, next: Partial<Channel>) =>
    setDraft((held) => editCamera(held, at, next));

  const chooseCount = () =>
    ask(
      'Camera channels',
      [{ label: 'No camera' }, ...COUNTS.map((n) => ({ label: String(n) }))],
      (at) => {
        if (at !== null) setDraft((held) => chooseCamera(held, at === 0 ? null : at));
      },
      'Choose from 1 to 16 channels, or no camera.',
    );

  const done = async () => {
    const answer = await saveCamera(unit.id, draft, save.send);
    if (answer === null) return feel.refused();
    setAnsweredChannels(answer.channels);
    setDraft(answer);
    feel.done();
  };

  return (
    <>
      <Group title="Camera channels">
        <ListRow
          title="Camera count"
          value={count === null ? 'No camera' : String(count)}
          onPress={canWrite ? chooseCount : undefined}
          chevron={canWrite}
        />
      </Group>
      <Refusal inset>{save.error}</Refusal>
      {count !== null && channels.length > 0 ? (
        <Group note="A channel switched off is private: it is neither watched live nor pulled from the card.">
          {channels.map((channel, at) =>
            canWrite ? (
              <RowField
                // biome-ignore lint/suspicious/noArrayIndexKey: a channel's number is its position
                key={at}
                value={channel.name}
                placeholder={`Channel ${at + 1}`}
                accessibilityLabel={`Name of channel ${at + 1}`}
                onChangeText={(text) => change(at, { name: text })}
                autoCapitalize="words"
                trailing={
                  <Switch
                    value={channel.on}
                    onValueChange={(on) => change(at, { on })}
                    trackColor={{ true: c.success }}
                    accessibilityLabel={`Watch ${channel.name}`}
                  />
                }
              />
            ) : (
              <ListRow
                // biome-ignore lint/suspicious/noArrayIndexKey: a channel's number is its position
                key={at}
                title={channel.name}
                value={channel.on ? 'On' : 'Off'}
                chevron={false}
              />
            ),
          )}
        </Group>
      ) : null}
      {canWrite ? (
        <Inset>
          <Button label="Save camera" kind="tinted" busy={save.busy} onPress={() => void done()} />
        </Inset>
      ) : null}
      <CameraHealth unit={shown} />
    </>
  );
}
