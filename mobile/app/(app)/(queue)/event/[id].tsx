// One card: the clip first, because that is what the reviewer came for, then the speed either
// side of the moment, where it happened, the ways out of the install, and the thread.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLoad, useSend } from '@/api/hooks';
import type { EventDetails, MediaRow } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { around } from '@/domain/find';
import { CARD_STATUS, eventLabel } from '@/domain/meta';
import { useReview } from '@/flows/review';
import { useSpeedAround } from '@/flows/speed';
import { feel } from '@/lib/feel';
import { dateTime, kmh, time } from '@/lib/format';
import { TrackMap } from '@/map';
import { Clip, usePullClip, useShareLink } from '@/media';
import { GUTTER, RADIUS, SPACE } from '@/theme';
import {
  Bars,
  Busy,
  Button,
  Card,
  Empty,
  Group,
  ListRow,
  Refusal,
  Segments,
  Thread,
  Txt,
} from '@/ui';

const channelOf = (clip: MediaRow) => (clip.channel === null ? 'Clip' : `Channel ${clip.channel}`);

function Footage({ clips }: { clips: MediaRow[] }) {
  const [shown, setShown] = useState(clips[0]?.id ?? '');
  const clip = clips.find((row) => row.id === shown) ?? clips[0];
  if (!clip) return <Empty icon="video.slash">No clip arrived with this card.</Empty>;
  return (
    <View style={{ gap: SPACE.md }}>
      <Clip key={clip.id} mediaId={clip.id} label={channelOf(clip)} />
      {clips.length > 1 ? (
        <Segments
          choices={clips.map((row) => ({ value: row.id, label: channelOf(row) }))}
          chosen={clip.id}
          onChoose={setShown}
          label="Channel"
        />
      ) : null}
    </View>
  );
}

function Speed({ vehicleId, at }: { vehicleId: string | null; at: string }) {
  const { values, mark, error } = useSpeedAround(vehicleId, at);
  if (!vehicleId || (values.length === 0 && !error)) return null;
  const span = around(at, LIMITS.chartPadS);
  return (
    <View style={{ paddingHorizontal: GUTTER, gap: SPACE.sm }}>
      <Txt face="section" tone="muted" heading>
        Speed
      </Txt>
      <Card>
        {error ? (
          <Refusal>{error}</Refusal>
        ) : (
          <Bars
            values={values}
            mark={mark}
            label={`Speed from ${time(span.from)} to ${time(span.to)}`}
            ends={[time(span.from), time(span.to)]}
          />
        )}
      </Card>
    </View>
  );
}

function Opened({ id, card, reload }: { id: string; card: EventDetails; reload: () => void }) {
  const { event } = card;
  const clips = card.media.filter((row) => row.kind === 'clip' && row.status === 'ready');
  const seat = event.lat !== null && event.lon !== null ? { lat: event.lat, lon: event.lon } : null;
  const state = CARD_STATUS[event.reviewStatus];
  const moved = useReview(reload);
  const link = useShareLink();
  const pull = usePullClip();
  const [asked, setAsked] = useState(false);
  const say = useSend('post', '/v1/events/{id}/comments');
  const [draft, setDraft] = useState('');

  const title = `${eventLabel(event.type)}, ${card.vehicleName ?? 'unclaimed camera'}`;

  const fetchFromCard = async () => {
    if (!event.vehicleId) return;
    const request = await pull.pull({
      vehicleId: event.vehicleId,
      // An alarm the camera raised without naming a lens is the road-facing one, channel 1.
      channels: [event.channel ?? 1],
      ...around(event.occurredAt, LIMITS.clipPadS),
    });
    setAsked(request !== null);
  };

  const comment = async () => {
    const body = draft.trim();
    if (!body) return;
    if ((await say.send({ params: { id }, body: { body } })) === null) return feel.refused();
    setDraft('');
    reload();
  };

  return (
    <ScrollView
      contentContainerStyle={{ paddingVertical: GUTTER, gap: SPACE.xl }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="interactive"
    >
      <Stack.Screen
        options={{
          title: eventLabel(event.type),
          headerRight: () => (
            <Button
              label={state.label}
              icon={state.icon}
              kind="plain"
              busy={moved.busy}
              onPress={() => moved.choose(id, event.reviewStatus)}
            />
          ),
        }}
      />
      <View style={{ paddingHorizontal: GUTTER }}>
        <Footage clips={clips} />
      </View>
      <Group>
        <ListRow
          title={card.vehicleName ?? 'Unclaimed camera'}
          subtitle={card.vehiclePlate ?? undefined}
          value={dateTime(event.occurredAt)}
          chevron={false}
        />
        {event.speedKmh === null ? null : (
          <ListRow title="Speed" value={kmh(event.speedKmh)} chevron={false} />
        )}
        <ListRow title="Severity" value={String(event.severity)} chevron={false} />
        {event.address ? <ListRow title={event.address} lines={2} chevron={false} /> : null}
        {event.outcome ? <ListRow title="Outcome" value={event.outcome} chevron={false} /> : null}
      </Group>
      <Speed vehicleId={event.vehicleId} at={event.occurredAt} />
      {seat ? (
        <View
          style={{
            height: 180,
            marginHorizontal: GUTTER,
            borderRadius: RADIUS.lg,
            borderCurve: 'continuous',
            overflow: 'hidden',
          }}
        >
          <TrackMap points={[]} pin={seat} fitLabel="Centre the place" />
        </View>
      ) : null}
      <Group
        title="Export"
        note={asked ? 'Asked the SD card. The clip lands under Videos › Pulled.' : undefined}
      >
        {clips.length > 0 ? (
          <ListRow
            title="Share a link"
            icon="link"
            iconTone="info"
            onPress={() =>
              link.share(
                clips.map((clip) => clip.id),
                title,
              )
            }
          />
        ) : null}
        {event.vehicleId ? (
          <ListRow
            title={`Pull ${LIMITS.clipPadS * 2} s from the SD card`}
            icon="sdcard"
            iconTone="info"
            onPress={() => void fetchFromCard()}
          />
        ) : null}
      </Group>
      {moved.error || link.error || pull.error ? (
        <View style={{ paddingHorizontal: GUTTER }}>
          <Refusal>{moved.error ?? link.error ?? pull.error}</Refusal>
        </View>
      ) : null}
      <Thread
        entries={card.thread}
        draft={draft}
        onDraft={setDraft}
        onPost={() => void comment()}
        busy={say.busy}
        error={say.error}
      />
    </ScrollView>
  );
}

export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const card = useLoad('/v1/events/{id}', { params: { id } });
  if (card.loading) return <Busy label="Asking the install for the card…" />;
  if (!card.data) return <Refusal>{card.error ?? 'This card is not on the install.'}</Refusal>;
  return <Opened id={id} card={card.data} reload={card.reload} />;
}
