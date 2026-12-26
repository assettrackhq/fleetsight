import { View } from 'react-native';
import type { SdClips } from '@/api/schema';
import { bytes, dateTime } from '@/lib/format';
import { Button, Empty, Group, ListRow, Refusal, Txt } from '@/ui';
import { byChannel, type ReadFailure, returnedBytes, wallClock } from './state';

export function CardClips({
  clips,
  timezone,
  onChoose,
}: {
  clips: SdClips['clips'];
  timezone?: string;
  onChoose: (channel: number, localTime: string) => void;
}) {
  if (clips.length === 0) {
    return (
      <Empty icon="video">
        No recordings returned. The card returned no clips for this day. This is an empty result,
        not a connection failure.
      </Empty>
    );
  }
  return (
    <>
      <Txt face="footnote" tone="muted" align="center" tabular>
        {clips.length} clips · {bytes(returnedBytes(clips))} across only the returned clips
      </Txt>
      {byChannel(clips).map((group) => (
        <View
          key={group.channel}
          role="group"
          accessibilityLabel={`Channel ${group.channel} clips`}
        >
          <Group title={`Channel ${group.channel}`}>
            {group.clips.map((clip) => (
              <ListRow
                key={`${clip.begin}-${clip.end}`}
                title={`${wallClock(clip.begin, timezone)}–${wallClock(clip.end, timezone)}`}
                subtitle={`${dateTime(clip.begin, timezone)} to ${dateTime(clip.end, timezone)}`}
                value={bytes(clip.sizeBytes)}
                onPress={() => onChoose(group.channel, wallClock(clip.begin, timezone))}
              />
            ))}
          </Group>
        </View>
      ))}
    </>
  );
}

export function RecordingRefusal({
  failure,
  onRetry,
}: {
  failure: ReadFailure;
  onRetry: () => void;
}) {
  return (
    <View role="alert" accessibilityLabel={failure.title} style={{ gap: 8 }}>
      <Refusal>
        {failure.title} {failure.reason}
      </Refusal>
      <Button label="Try again" kind="tinted" onPress={onRetry} />
    </View>
  );
}
