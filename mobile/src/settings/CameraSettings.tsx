// Camera preferences are one write: the ordered channel list and how many channels the unit has.
import { useEffect, useRef, useState } from 'react';
import { Platform, Switch } from 'react-native';
import { useSend } from '@/api/hooks';
import type { Channel, Unit } from '@/api/schema';
import { CAMERA_STATUS, cameraHealthLines } from '@/domain/camera';
import { feel } from '@/lib/feel';
import { since } from '@/lib/format';
import { useTheme } from '@/theme';
import { ask, Button, Group, Inset, ListRow, Refusal, RowField } from '@/ui';
import { CAMERA_COUNTS, CameraCountPicker } from './CameraCountPicker';
import { cameraDraft, chooseCamera, editCamera, saveCamera } from './cameraDraft';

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

export function CameraSettings({
  unit,
  canWrite,
  draftMounted = false,
}: {
  unit: Unit;
  canWrite: boolean;
  draftMounted?: boolean;
}) {
  const { c } = useTheme();
  const save = useSend('patch', '/v1/vehicles/{id}');
  const writable = useRef(canWrite);
  useEffect(() => {
    // A control removed by the permission failure must not complete a later unauthorized write.
    writable.current = canWrite;
  }, [canWrite]);
  const [draft, setDraft] = useState(() => cameraDraft(unit));
  const { count, channels } = draft;
  const [answeredChannels, setAnsweredChannels] = useState<Channel[] | null>(null);
  const [pickingCount, setPickingCount] = useState(false);
  // The PATCH answers no derived cameraHealth; its channel names still explain the retained health.
  const shown: Unit = { ...unit, channels: answeredChannels ?? unit.channels };

  const change = (at: number, next: Partial<Channel>) =>
    setDraft((held) => editCamera(held, at, next));

  const selectCount = (next: number | null) => {
    setDraft((held) => chooseCamera(held, next));
    setPickingCount(false);
  };

  const chooseCount = () => {
    if (Platform.OS !== 'ios') {
      feel.tap();
      setPickingCount(true);
      return;
    }
    ask(
      'Camera channels',
      [{ label: 'No camera' }, ...CAMERA_COUNTS.map((n) => ({ label: String(n) }))],
      (at) => {
        if (at !== null) selectCount(at === 0 ? null : at);
      },
      'Choose from 1 to 16 channels, or no camera.',
    );
  };

  const done = async () => {
    if (!writable.current) return;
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
      {pickingCount ? (
        <CameraCountPicker
          selected={count}
          onSelect={selectCount}
          onCancel={() => setPickingCount(false)}
        />
      ) : null}
      <Refusal inset>{save.error}</Refusal>
      {count !== null && channels.length > 0 ? (
        <Group note="A channel switched off is private: it is neither watched live nor pulled from the card.">
          {channels.map((channel, at) =>
            canWrite || draftMounted ? (
              <RowField
                // biome-ignore lint/suspicious/noArrayIndexKey: a channel's number is its position
                key={at}
                value={channel.name}
                placeholder={`Channel ${at + 1}`}
                accessibilityLabel={`Name of channel ${at + 1}`}
                onChangeText={(text) => {
                  if (canWrite) change(at, { name: text });
                }}
                autoCapitalize="words"
                trailing={
                  <Switch
                    value={channel.on}
                    onValueChange={(on) => change(at, { on })}
                    disabled={!canWrite}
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
