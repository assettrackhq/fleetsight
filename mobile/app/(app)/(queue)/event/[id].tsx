// One card: the clip first, because that is what the reviewer came for, then what the gateway
// said about it, then the move and the thread.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLoad, useSend } from '@/api/hooks';
import type { CardStatus, MediaRow } from '@/api/schema';
import { CARD_ORDER, CARD_STATUS, eventIcon, eventLabel, eventTone } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { dateTime, duration, kmh, time } from '@/lib/format';
import { TrackMap } from '@/map';
import { Clip } from '@/media';
import { GUTTER, RADIUS, SPACE } from '@/theme';
import {
  ask,
  Busy,
  Button,
  Card,
  Empty,
  Field,
  Group,
  ListRow,
  Pill,
  Refusal,
  Row,
  Txt,
} from '@/ui';

const clipLabel = (clip: MediaRow): string =>
  [clip.channel === null ? null : `Channel ${clip.channel}`, duration(clip.durationMs)]
    .filter(Boolean)
    .join(' · ');

export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const card = useLoad('/v1/events/{id}', { params: { id } });
  const review = useSend('post', '/v1/events/{id}/review');
  const say = useSend('post', '/v1/events/{id}/comments');
  const [draft, setDraft] = useState('');

  if (card.loading) return <Busy label="Asking the install for the card…" />;
  if (!card.data) return <Refusal>{card.error ?? 'This card is not on the install.'}</Refusal>;

  const { event, media, thread } = card.data;
  const clips = media.filter((row) => row.kind === 'clip' && row.status === 'ready');
  const seat = event.lat !== null && event.lon !== null ? { lat: event.lat, lon: event.lon } : null;
  const state = CARD_STATUS[event.reviewStatus];

  const move = async (status: CardStatus) => {
    const went = await review.send({ params: { id }, body: { status } });
    if (went === null) {
      feel.refused();
      return;
    }
    feel.done();
    card.reload();
  };

  // Four states is one state too many for a row of chips on a phone: the sheet names them where
  // the thumb already is, and says which one the card is in now.
  const moveSheet = () => {
    const picks = CARD_ORDER.filter((status) => status !== event.reviewStatus);
    ask(
      'Where it stands',
      picks.map((status) => ({ label: CARD_STATUS[status].label })),
      (at) => {
        const picked = at === null ? undefined : picks[at];
        if (picked) void move(picked);
      },
      `Now: ${state.label}`,
    );
  };

  const comment = async () => {
    const body = draft.trim();
    if (!body) return;
    const went = await say.send({ params: { id }, body: { body } });
    if (went === null) {
      feel.refused();
      return;
    }
    setDraft('');
    card.reload();
  };

  return (
    <ScrollView
      contentContainerStyle={{ paddingVertical: GUTTER, gap: SPACE.xl }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="interactive"
    >
      <Stack.Screen options={{ title: eventLabel(event.type) }} />
      {card.error ? (
        <View style={{ paddingHorizontal: GUTTER }}>
          <Refusal>{card.error}</Refusal>
        </View>
      ) : null}
      <View style={{ paddingHorizontal: GUTTER }}>
        {clips.length === 0 ? (
          <Empty icon="video.slash">No clip arrived with this card.</Empty>
        ) : (
          <View style={{ gap: SPACE.md }}>
            {clips.map((clip) => (
              <Clip key={clip.id} mediaId={clip.id} label={clipLabel(clip)} />
            ))}
          </View>
        )}
      </View>
      <Group title="The card">
        <ListRow
          title={`Severity ${event.severity}`}
          icon={eventIcon(event.type)}
          iconTone={eventTone(event)}
          trailing={<Pill label={state.label} tone={state.tone} icon={state.icon} />}
          chevron={false}
        />
        <ListRow
          title={card.data.vehicleName ?? 'Unclaimed camera'}
          subtitle={card.data.vehiclePlate ?? undefined}
          chevron={false}
        />
        <ListRow title="When" value={dateTime(event.occurredAt)} lines={1} chevron={false} />
        {event.speedKmh === null ? null : (
          <ListRow title="Speed" value={kmh(event.speedKmh)} chevron={false} />
        )}
        <ListRow title={event.address ?? 'No address for this card.'} lines={2} chevron={false} />
        {event.outcome ? <ListRow title="Outcome" value={event.outcome} chevron={false} /> : null}
      </Group>
      {seat ? (
        <View
          style={{
            height: 200,
            marginHorizontal: GUTTER,
            borderRadius: RADIUS.lg,
            borderCurve: 'continuous',
            overflow: 'hidden',
          }}
        >
          <TrackMap points={[]} pin={seat} fitLabel="Centre the place" />
        </View>
      ) : null}
      <Group note="Moving a card is written to the install's audit log under your name.">
        <ListRow title="Where it stands" value={state.label} onPress={moveSheet} />
      </Group>
      {review.error ? (
        <View style={{ paddingHorizontal: GUTTER }}>
          <Refusal>{review.error}</Refusal>
        </View>
      ) : null}
      <View style={{ gap: SPACE.sm, paddingHorizontal: GUTTER }}>
        <Txt face="section" tone="muted" heading>
          Thread
        </Txt>
        {thread.length === 0 ? (
          <Card>
            <Empty icon="bubble.left">Nobody has said anything yet.</Empty>
          </Card>
        ) : (
          <View style={{ gap: SPACE.sm }}>
            {thread.map((entry) => (
              <Card key={entry.id} style={{ gap: SPACE.xs }}>
                <Row between>
                  <Txt face="footnote" weight="600">
                    {entry.authorName}
                  </Txt>
                  <Txt face="footnote" tone="muted" tabular>
                    {time(entry.at)}
                  </Txt>
                </Row>
                <Txt face="subhead">{entry.body}</Txt>
              </Card>
            ))}
          </View>
        )}
        <View style={{ gap: SPACE.md, marginTop: SPACE.sm }}>
          <Field
            label="Say something"
            value={draft}
            onChangeText={setDraft}
            placeholder="What you saw in the clip"
            autoCapitalize="sentences"
            multiline
          />
          {say.error ? <Refusal>{say.error}</Refusal> : null}
          <Button
            label="Post"
            kind="tinted"
            onPress={() => void comment()}
            busy={say.busy}
            disabled={!draft.trim()}
          />
        </View>
      </View>
    </ScrollView>
  );
}
