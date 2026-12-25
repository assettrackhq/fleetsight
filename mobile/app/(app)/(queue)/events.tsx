// The review queue: newest card first, grouped by day, filtered by where it stands. A page arrives
// and is appended, page one replaces everything, and reaching the end of the list asks for more.
// A long press on a card moves it without opening it. A chip narrows every state, to the cards the
// signed-in person owns or to the severe ones; counts follow severity, and Mine has none to show.
import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import type { CardStatus } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { CARD_ORDER, LEVEL } from '@/domain/meta';
import { go } from '@/flows/go';
import { useReview } from '@/flows/review';
import { byDay } from '@/lib/format';
import { usePaged, usePaging } from '@/lib/pages';
import { to } from '@/navigation/routes';
import { GUTTER, SPACE, useTheme } from '@/theme';
import {
  Busy,
  Chips,
  Empty,
  EventRow,
  Icon,
  MenuLink,
  Refusal,
  RowDivider,
  Segments,
  Tap,
  Txt,
} from '@/ui';

// The segment's room fits four words, not "Action needed 12"; Done counts every card ever closed,
// a number nobody acts on.
const SHORT: Record<CardStatus, string> = {
  new: 'New',
  in_review: 'Review',
  action_needed: 'Action',
  done: 'Done',
};
type Narrow = 'mine' | 'high';

export default function Events() {
  const { c } = useTheme();
  const [review, setReview] = useState<CardStatus>('new');
  const [narrowed, setNarrowed] = useState<Narrow | null>(null);
  const { me, readerTimezone } = useSession();
  const assignee = narrowed === 'mine' && me ? me.id : undefined;
  const severity = narrowed === 'high' ? String(LEVEL.high.floor) : undefined;
  const counts = usePoll('/v1/events/counts', { query: { severity }, skip: narrowed === 'mine' });
  const paging = usePaging(`${review}:${narrowed ?? ''}`);
  const load = usePoll('/v1/events', {
    query: {
      review,
      assignee,
      severity,
      page: String(paging.page),
      pageSize: String(LIMITS.pageSize),
    },
  });
  const { rows, more, pulling, pull, reload, next } = usePaged(
    paging,
    load,
    (answer) => answer.events,
    (card) => card.event.id,
    counts.reload,
  );
  const moved = useReview(reload);
  const choices = CARD_ORDER.map((status) => {
    const n = status === 'done' || narrowed === 'mine' ? 0 : counts.data?.[status];
    return { value: status, label: n ? `${SHORT[status]} ${n}` : SHORT[status] };
  });
  const narrows: { value: Narrow; label: string }[] = [
    ...(me ? [{ value: 'mine' as const, label: 'Mine' }] : []),
    { value: 'high', label: 'High and critical' },
  ];
  const sections = useMemo(
    () => byDay(rows, (card) => card.event.occurredAt, readerTimezone ?? undefined),
    [rows, readerTimezone],
  );

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: 'Events',
          headerRight: () => (
            <View style={{ flexDirection: 'row', gap: SPACE.lg }}>
              <Tap onPress={go(to('eventSearch'))} label="Search events">
                <Icon name="magnifyingglass" size={22} tone="accent" />
              </Tap>
              <Tap onPress={go('/firings')} label="Alert firings">
                <Icon name="bell.badge" size={22} tone="accent" />
              </Tap>
            </View>
          ),
        }}
      />
      {load.error || moved.error ? (
        <View style={{ padding: GUTTER }}>
          <Refusal>{load.error ?? moved.error}</Refusal>
        </View>
      ) : null}
      {load.loading ? (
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
            <View style={{ paddingVertical: SPACE.md, gap: SPACE.sm }}>
              <Segments
                choices={choices}
                chosen={review}
                onChoose={setReview}
                label="Review state"
                style={{ marginHorizontal: GUTTER }}
              />
              <Chips choices={narrows} chosen={narrowed} onChoose={setNarrowed} label="Narrow" />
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
            load.error || moved.error ? undefined : (
              <Empty icon="checkmark.circle">
                {narrowed === 'mine'
                  ? 'Nothing of yours in this state.'
                  : 'Nothing waiting under this filter.'}
              </Empty>
            )
          }
          ListFooterComponent={
            more ? <Busy label="Older cards…" /> : <View style={{ height: SPACE.xxl }} />
          }
          // Half a screen ahead, so the next page is already there when the thumb arrives.
          onEndReachedThreshold={0.5}
          onEndReached={next}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.card }}>
              <MenuLink
                href={{ pathname: '/event/[id]', params: { id: item.event.id } }}
                items={moved.items(item.event.id, item.event.reviewStatus)}
              >
                <Pressable accessibilityLabel={item.event.type}>
                  <EventRow card={item} told zone={readerTimezone ?? undefined} />
                </Pressable>
              </MenuLink>
            </View>
          )}
        />
      )}
    </View>
  );
}
