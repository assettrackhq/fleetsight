// A camera full screen: pick the channel, the quality, record what it shows, or keep the half
// minute that has just gone by, which the SD card still holds.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePoll } from '@/api/hooks';
import type { Unit } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { usableChannels } from '@/domain/channels';
import { LiveView, PULL_LANDS, usePullClip, useRecord } from '@/media';
import { useBack } from '@/navigation/back';
import { channelParam } from '@/navigation/params';
import { FIXED, GUTTER, RADIUS, SPACE } from '@/theme';
import { Busy, Button, Glass, Icon, Refusal, Row, Segments, Tap, Txt } from '@/ui';

function Watching({ unit }: { unit: Unit }) {
  const inset = useSafeAreaInsets();
  const channels = usableChannels(unit);
  const { channel: linked } = useLocalSearchParams<{ id: string; channel?: string | string[] }>();
  const requestedText = channelParam(
    linked,
    channels.map((item) => item.n),
  );
  const requested = requestedText === null ? null : Number(requestedText);
  const initial =
    requested !== null && channels.some((item) => item.n === requested)
      ? requested
      : (channels[0]?.n ?? 1);
  const [channel, setChannel] = useState(initial);
  useEffect(() => {
    // Keep a shared link and the visible camera selection on the same channel.
    if (requested !== null && channels.some((item) => item.n === requested)) setChannel(requested);
    else if (linked !== undefined && linked !== String(channel)) {
      router.setParams({ channel: String(channel) });
    }
  }, [channel, channels, linked, requested]);
  const [hd, setHd] = useState(false);
  const record = useRecord(unit.id, channel);
  const keep = usePullClip();

  const keepLast = async () => {
    const to = new Date();
    const from = new Date(to.getTime() - LIMITS.clipPadS * 1000);
    await keep.pull({
      vehicleId: unit.id,
      channels: [channel],
      from: from.toISOString(),
      to: to.toISOString(),
      now: true,
    });
  };

  return (
    <View style={{ flex: 1 }}>
      <LiveView
        stream={{ vehicleId: unit.id, channel, hd }}
        muted={false}
        controls
        style={{ flex: 1 }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: inset.bottom + SPACE.lg,
          left: GUTTER,
          right: GUTTER,
          gap: SPACE.md,
        }}
      >
        <Refusal>{record.error ?? keep.error}</Refusal>
        {keep.asked ? (
          <Txt face="footnote" align="center" style={{ color: FIXED.ink }}>
            Asked the SD card for the last {LIMITS.clipPadS} s. {PULL_LANDS}
          </Txt>
        ) : null}
        {channels.length > 1 ? (
          <Segments
            choices={channels.map((c) => ({ value: String(c.n), label: c.name }))}
            chosen={String(channel)}
            onChoose={(n) => {
              setChannel(Number(n));
              router.setParams({ channel: n });
            }}
            label="Channel"
          />
        ) : null}
        <Row gap={SPACE.sm}>
          <Button
            label={hd ? 'HD' : 'SD'}
            icon="sparkles.tv"
            kind="tinted"
            onPress={() => setHd((on) => !on)}
            style={{ flex: 1 }}
          />
          <Button
            label={record.since === null ? 'Record' : 'Stop'}
            icon={record.since === null ? 'record.circle' : 'stop.circle.fill'}
            kind={record.since === null ? 'tinted' : 'danger'}
            busy={record.busy}
            onPress={() => void record.toggle()}
            style={{ flex: 1 }}
          />
          <Button
            label={`Last ${LIMITS.clipPadS} s`}
            icon="clock.arrow.circlepath"
            kind="tinted"
            busy={keep.busy}
            onPress={() => void keepLast()}
            style={{ flex: 1 }}
          />
        </Row>
      </View>
    </View>
  );
}

export default function Live() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const inset = useSafeAreaInsets();
  const { data: unit, error, loading } = usePoll('/v1/vehicles/{id}', { params: { id } });
  return (
    <View style={{ flex: 1, backgroundColor: FIXED.ground }}>
      {unit ? (
        <Watching key={unit.id} unit={unit} />
      ) : loading ? (
        <Busy label="Asking the install for this unit…" />
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', padding: GUTTER }}>
          <Refusal>{error ?? 'This unit is not on the install.'}</Refusal>
        </View>
      )}
      {/* The bar stays whatever the stream does: a full-screen modal with no way out is a trap. */}
      <View
        style={{ position: 'absolute', top: inset.top + SPACE.sm, left: GUTTER, right: GUTTER }}
      >
        <Row between>
          <Glass
            radius={RADIUS.pill}
            style={{ paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm }}
          >
            <Txt face="subhead" weight="600" style={{ color: FIXED.ink }} numberOfLines={1}>
              {unit?.name ?? 'Live'}
            </Txt>
          </Glass>
          <Glass radius={RADIUS.pill}>
            <Tap onPress={useBack('/')} label="Close">
              <Icon name="xmark" size={18} colour={FIXED.ink} />
            </Tap>
          </Glass>
        </Row>
      </View>
    </View>
  );
}
