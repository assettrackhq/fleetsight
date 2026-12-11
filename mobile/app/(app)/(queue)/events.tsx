// The review queue: newest card first, grouped by day, filtered by where it stands. A page arrives
// and is appended, page one replaces everything, and reaching the end of the list asks for more.
// A long press on a card moves it without opening it.
import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import type { CardStatus, EventCard } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { CARD_ORDER, CARD_STATUS } from '@/domain/meta';
import { useReview } from '@/flows/review';
import { dayLabel, dayOf } from '@/lib/format';
import { useAppended } from '@/lib/pages';
import { usePull } from '@/lib/pull';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Empty, EventRow, MenuLink, Refusal, RowDivider, Segments, Txt } from '@/ui';

const CHOICES = CARD_ORDER.map((status) => ({ value: status, label: CARD_STATUS[status].label }));

const byDay = (cards: EventCard[]) => {
  const days = new Map<string, EventCard[]>();
  for (const card of cards) {
    const day = dayOf(new Date(card.event.occurredAt));
    days.set(day, [...(days.get(day) ?? []), card]);
  }
  return [...days].map(([day, data]) => ({ title: dayLabel(day), data }));
};

export default function Events() {
  const { c } = useTheme();
  const [review, setReview] = useState<CardStatus>('new');
  const [page, setPage] = useState(1);
  const load = usePoll('/v1/events', {
    query: { review, page: String(page), pageSize: String(LIMITS.pageSize) },
  });
  const { data, error, loading } = load;
  const { rows, more } = useAppended(data, data?.events, (card) => card.event.id, review);
  // A pull starts over from page one: the poll only re-reads the page it is on, so a card that
  // arrived at the top would never show for somebody who had scrolled on.
  const { pulling, pull } = usePull({
    ...load,
    reload: () => {
      setPage(1);
      load.reload();
    },
  });
  const moved = useReview(() => {
    setPage(1);
    load.reload();
  });
  const sections = useMemo(() => byDay(rows), [rows]);

  const pick = (status: CardStatus) => {
    setReview(status);
    setPage(1);
  };

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: 'Events' }} />
      {error || moved.error ? (
        <View style={{ padding: GUTTER }}>
          <Refusal>{error ?? moved.error}</Refusal>
        </View>
      ) : null}
      {loading ? (
        <Busy label="Asking the install for the queue…" />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(card) => card.event.id}
          ItemSeparatorComponent={RowDivider}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
          contentInsetAdjustmentBehavior="automatic"
          stickySectionHeadersEnabled={false}
          ListHeaderComponent={
            <View style={{ paddingHorizontal: GUTTER, paddingVertical: SPACE.md }}>
              <Segments choices={CHOICES} chosen={review} onChoose={pick} label="Review state" />
            </View>
          }
          renderSectionHeader={({ section }) => (
            <Txt
              face="footnote"
              tone="muted"
              weight="600"
              heading
              style={{ paddingHorizontal: GUTTER, paddingTop: SPACE.lg, paddingBottom: SPACE.xs }}
            >
              {section.title}
            </Txt>
          )}
          ListEmptyComponent={
            <Empty icon="checkmark.circle">Nothing waiting under this filter.</Empty>
          }
          ListFooterComponent={
            more ? <Busy label="Older cards…" /> : <View style={{ height: SPACE.xxl }} />
          }
          // Half a screen ahead, so the next page is already there when the thumb arrives.
          onEndReachedThreshold={0.5}
          // Only once the page asked for has landed: the list can report its end again before
          // that, and a second step would skip a page.
          onEndReached={() => {
            if (more && data?.page === page) setPage((n) => n + 1);
          }}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.card }}>
              <MenuLink
                href={{ pathname: '/event/[id]', params: { id: item.event.id } }}
                items={moved.items(item.event.id, item.event.reviewStatus)}
              >
                <Pressable accessibilityLabel={item.event.type}>
                  <EventRow card={item} told />
                </Pressable>
              </MenuLink>
            </View>
          )}
        />
      )}
    </View>
  );
}
