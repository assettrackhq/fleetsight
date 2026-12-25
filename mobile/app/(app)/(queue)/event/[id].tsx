// The review keeps its evidence, related timeline and comments together. A refused edit leaves the
// published card untouched; the returned event is the only review state this screen adopts.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { useLoad, useSend } from '@/api/hooks';
import type { EventCard, EventDetails, MediaRow } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { around } from '@/domain/find';
import { CARD_STATUS, eventLabel, severityLabel } from '@/domain/meta';
import { inThreadOrder, type ReviewField, type ReviewValue } from '@/events/query';
import { ReviewControls } from '@/events/ReviewControls';
import { go } from '@/flows/go';
import { useReview } from '@/flows/review';
import { useSpeedAround } from '@/flows/speed';
import { feel } from '@/lib/feel';
import { dateTime, dayOf, speed, time } from '@/lib/format';
import { TrackMap } from '@/map';
import { Clip, PULL_LANDS, usePullClip, useShareLink } from '@/media';
import { RecordMissing } from '@/navigation/RecordMissing';
import { goTrack, to } from '@/navigation/routes';
import { SPACE } from '@/theme';
import {
  Bars,
  Busy,
  Button,
  Card,
  Empty,
  Frame,
  Group,
  Inset,
  ListRow,
  Page,
  Refusal,
  Segments,
  Thread,
  TownsCredit,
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
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  if (!vehicleId || (values.length === 0 && !error)) return null;
  const span = around(at, LIMITS.chartPadS);
  return (
    <Inset gap={SPACE.sm}>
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
            label={`Speed from ${time(span.from, zone)} to ${time(span.to, zone)}`}
            ends={[time(span.from, zone), time(span.to, zone)]}
          />
        )}
      </Card>
    </Inset>
  );
}

function Opened({ id, card, reload }: { id: string; card: EventDetails; reload: () => void }) {
  const { measurement: units, readerTimezone } = useSession();
  const { can } = useAccess();
  const canWrite = can('card.write');
  const [held, setHeld] = useState<EventDetails>(card);
  // Comments and focus reload through the parent; accepted writes still adopt their returned card.
  useEffect(() => setHeld(card), [card]);
  const adopt = useCallback(
    (answer: EventCard) => {
      setHeld((previous) => ({ ...previous, ...answer }));
      // Cancel any pre-write focus read before its older snapshot can replace the accepted card.
      reload();
    },
    [reload],
  );
  const moved = useReview(adopt);
  const people = useLoad('/v1/users', { skip: !canWrite });
  const link = useShareLink();
  const pull = usePullClip();
  const say = useSend('post', '/v1/events/{id}/comments');
  const [draft, setDraft] = useState('');
  const zone = readerTimezone ?? undefined;
  const { event } = held;
  const clips = held.media.filter((row) => row.kind === 'clip' && row.status === 'ready');
  const seat =
    event.position.latitude !== null && event.position.longitude !== null
      ? { lat: event.position.latitude, lon: event.position.longitude }
      : null;
  const state = CARD_STATUS[event.reviewStatus];
  const title = `${eventLabel(event.type)}, ${held.vehicleName ?? 'unclaimed camera'}`;
  const fetchFromCard = async () => {
    if (!event.vehicleId) return;
    await pull.pull({
      vehicleId: event.vehicleId,
      channels: [event.channel ?? 1],
      ...around(event.occurredAt, LIMITS.clipPadS),
    });
  };
  const edit = (field: ReviewField, value: ReviewValue) => void moved.change(held, field, value);
  const comment = async () => {
    const body = draft.trim();
    if (!body || !canWrite) return;
    if ((await say.send({ params: { id }, body: { body } })) === null) return feel.refused();
    setDraft('');
    reload();
  };
  return (
    <Page>
      <Stack.Screen
        options={{
          title: eventLabel(event.type),
          headerRight: () =>
            canWrite ? (
              <Button
                label={state.label}
                icon={state.icon}
                kind="plain"
                busy={moved.busy}
                onPress={() => moved.choose(held)}
              />
            ) : null,
        }}
      />
      <Inset>
        <Footage clips={clips} />
      </Inset>
      <Group>
        <ListRow
          title={held.vehicleName ?? 'Unclaimed camera'}
          subtitle={held.vehiclePlate ?? undefined}
          value={dateTime(event.occurredAt, zone)}
          onPress={event.vehicleId ? go(to('unit', { id: event.vehicleId })) : undefined}
          chevron={Boolean(event.vehicleId)}
        />
        {event.position.speed === null ? null : (
          <ListRow title="Speed" value={speed(event.position.speed, units)} chevron={false} />
        )}
        <ListRow title="Severity" value={severityLabel(event.severity)} chevron={false} />
        {event.address ? <ListRow title={event.address} lines={2} chevron={false} /> : null}
      </Group>
      <ReviewControls
        card={held}
        people={people.data}
        canWrite={canWrite}
        busy={moved.busy}
        error={people.error}
        onEdit={(body) => {
          const field =
            body.status !== undefined
              ? 'status'
              : body.assigneeId !== undefined
                ? 'assigneeId'
                : 'outcome';
          edit(field, body[field]);
        }}
      />
      {!canWrite ? (
        <Inset>
          <Txt face="footnote" tone="muted">
            Review and comments require card.write. This card, its clips and its activity remain
            readable.
          </Txt>
        </Inset>
      ) : null}
      <Speed vehicleId={event.vehicleId} at={event.occurredAt} />
      {seat ? (
        <Frame height={180}>
          <TrackMap points={[]} pin={seat} fitLabel="Centre the place" />
        </Frame>
      ) : null}
      {held.trip || held.related.length > 0 ? (
        <Group title="Related activity">
          {held.trip && event.vehicleId ? (
            <ListRow
              title="Trip at this moment"
              subtitle={`${dateTime(held.trip.begin, zone)} to ${dateTime(held.trip.end, zone)}`}
              onPress={go(goTrack(event.vehicleId, dayOf(new Date(held.trip.begin), zone)))}
            />
          ) : null}
          {held.related.map((related) => (
            <ListRow
              key={related.id}
              title={eventLabel(related.type)}
              subtitle={
                dateTime(related.occurredAt, zone) +
                (related.assigneeName ? ` · ${related.assigneeName}` : '')
              }
              value={CARD_STATUS[related.reviewStatus].label}
              onPress={go(to('event', { id: related.id }))}
            />
          ))}
        </Group>
      ) : null}
      <Group title="Export" note={pull.asked ? `Asked the SD card. ${PULL_LANDS}` : undefined}>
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
      <Refusal inset>{moved.error ?? link.error ?? pull.error}</Refusal>
      <Thread
        zone={zone}
        entries={inThreadOrder(held.thread)}
        draft={draft}
        onDraft={setDraft}
        onPost={() => void comment()}
        busy={say.busy}
        error={say.error}
        canWrite={canWrite}
      />
      <TownsCredit />
    </Page>
  );
}

export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const card = useLoad('/v1/events/{id}', { params: { id } });
  if (card.loading) return <Busy label="Asking the install for the card…" />;
  if (!card.data)
    return (
      <RecordMissing fallback={to('events', {})}>
        {readFailure(card.error ?? 'This card is not on the install.', card.cause)}
      </RecordMissing>
    );
  return <Opened key={id} id={id} card={card.data} reload={card.reload} />;
}
