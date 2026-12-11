// The review queue: newest card first, filtered by where it stands. A page arrives, is appended,
// and the first page replaces everything, which is what a poll of page one means. The next page
// is fetched by reaching the end of the list, because a thumb scrolling is the request.
import { router, Stack } from 'expo-router';
import { memo, useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import type { CardStatus, EventCard } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { CARD_ORDER, CARD_STATUS, eventIcon, eventLabel, eventTone } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { dateTime } from '@/lib/format';
import { usePull } from '@/lib/pull';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Divider, Empty, ListRow, Pill, Refusal, Segments } from '@/ui';

const CHOICES = CARD_ORDER.map((status) => ({ value: status, label: CARD_STATUS[status].label }));

const Queued = memo(function Queued({
  card,
  // The filter above the list already says where every card in it stands; repeating that on each
  // row is a word that never varies, so the pill appears only when the list is not filtered to it.
  told,
  onSelect,
}: {
  card: EventCard;
  told: boolean;
  onSelect: (id: string) => void;
}) {
  const { event } = card;
  const state = CARD_STATUS[event.reviewStatus];
  return (
    <ListRow
      title={eventLabel(event.type)}
      subtitle={[
        card.vehicleName ?? 'Unclaimed camera',
        dateTime(event.occurredAt),
        card.clipId ? 'clip' : null,
      ]
        .filter(Boolean)
        .join(' · ')}
      onPress={() => onSelect(event.id)}
      icon={eventIcon(event.type)}
      iconTone={eventTone(event)}
      trailing={told ? null : <Pill label={state.label} tone={state.tone} icon={state.icon} />}
    />
  );
});

export default function Events() {
  const { c } = useTheme();
  const [review, setReview] = useState<CardStatus | null>('new');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<EventCard[]>([]);
  const load = usePoll('/v1/events', {
    query: {
      review: review ?? undefined,
      page: String(page),
      pageSize: String(LIMITS.pageSize),
    },
  });
  const { data, error, loading } = load;
  const { pulling, pull } = usePull(load);

  useEffect(() => {
    if (!data) return;
    setRows((held) => {
      if (data.page <= 1) return data.events;
      const known = new Set(held.map((card) => card.event.id));
      return [...held, ...data.events.filter((card) => !known.has(card.event.id))];
    });
  }, [data]);

  const pick = (status: CardStatus | null) => {
    setReview(status);
    setPage(1);
    setRows([]);
  };

  const open = useCallback((id: string) => {
    feel.select();
    router.push({ pathname: '/event/[id]', params: { id } });
  }, []);

  const more = data !== null && rows.length < data.total;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: 'Events' }} />
      {error ? (
        <View style={{ padding: GUTTER }}>
          <Refusal>{error}</Refusal>
        </View>
      ) : null}
      {loading ? (
        <Busy label="Asking the install for the queue…" />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(card) => card.event.id}
          ItemSeparatorComponent={() => <Divider inset={GUTTER} />}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
          contentInsetAdjustmentBehavior="automatic"
          // The filter scrolls with the list: under a large title it belongs to the content, and
          // pinning it would leave a second bar between the title and the first card.
          ListHeaderComponent={
            <View style={{ paddingHorizontal: GUTTER, paddingVertical: SPACE.md }}>
              <Segments
                choices={CHOICES}
                chosen={review ?? 'new'}
                onChoose={pick}
                label="Review state"
              />
            </View>
          }
          ListEmptyComponent={
            <Empty icon="checkmark.circle">Nothing waiting under this filter.</Empty>
          }
          ListFooterComponent={
            more ? <Busy label="Older cards…" /> : <View style={{ height: SPACE.xxl }} />
          }
          // Half a screen ahead, so the next page is already there when the thumb arrives.
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (more) setPage((n) => n + 1);
          }}
          style={{ backgroundColor: c.card }}
          renderItem={({ item }) => (
            <Queued card={item} told={item.event.reviewStatus === review} onSelect={open} />
          )}
        />
      )}
    </View>
  );
}
