// The review queue: review state plus the exact shared event filters. Router parameters survive
// opening a card and Back; page one replaces the list and later pages append without duplicates.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, View } from 'react-native';
import { accessDecision, useAccess } from '@/api/access';
import { useLoad, usePoll } from '@/api/hooks';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { CARD_ORDER } from '@/domain/meta';
import { activeEventFilters, EventFiltersSheet } from '@/events/filters';
import { countsQuery, eventFilters, filterParams, wireParams } from '@/events/query';
import { go } from '@/flows/go';
import { useReview } from '@/flows/review';
import { byDay } from '@/lib/format';
import { usePaged, usePaging } from '@/lib/pages';
import { to } from '@/navigation/routes';
import { GUTTER, SPACE, useTheme } from '@/theme';
import {
  Busy,
  Button,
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

const SHORT = { new: 'New', in_review: 'Review', action_needed: 'Action', done: 'Done' } as const;

export default function Events() {
  const { c } = useTheme();
  const linked = useLocalSearchParams<{
    type?: string | string[];
    unit?: string | string[];
    units?: string | string[];
    groups?: string | string[];
    severity?: string | string[];
    q?: string | string[];
    from?: string | string[];
    to?: string | string[];
    review?: string | string[];
    assignee?: string | string[];
  }>();
  const filters = eventFilters(linked);
  const [filtering, setFiltering] = useState(false);
  const { me, readerTimezone } = useSession();
  const access = useAccess();
  const canWrite = access.can('card.write');
  const units = useLoad('/v1/vehicles', { skip: !filtering });
  const groups = useLoad('/v1/unit-groups', { skip: !filtering });
  const people = useLoad('/v1/users', { skip: !filtering });
  const counts = usePoll('/v1/events/counts', { query: countsQuery(filters) });
  const shape = JSON.stringify(filters);
  const paging = usePaging(shape);
  const load = usePoll('/v1/events', {
    query: {
      ...wireParams(filters, me?.id),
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
  const apply = (next: typeof filters) =>
    router.setParams({ ...filterParams(filters, true), ...filterParams(next) });
  const choices = CARD_ORDER.map((status) => ({
    value: status,
    label: `${SHORT[status]}${counts.data ? ` ${counts.data[status]}` : ''}`,
  }));
  const sections = useMemo(
    () => byDay(rows, (card) => card.event.occurredAt, readerTimezone ?? undefined),
    [rows, readerTimezone],
  );
  const readonly = accessDecision(access, 'card.write');
  const searchError = filtering ? (units.error ?? groups.error ?? people.error) : null;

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
      {load.error || moved.error || counts.error ? (
        <View style={{ padding: GUTTER }}>
          <Refusal>{load.error ?? moved.error ?? counts.error}</Refusal>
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
                chosen={filters.review}
                onChoose={(review) => apply({ ...filters, review })}
                label="Review state"
                style={{ marginHorizontal: GUTTER }}
              />
              <Button
                label={`Filters${activeEventFilters(filters) ? ` (${activeEventFilters(filters)})` : ''}`}
                icon="slider.horizontal.3"
                kind="plain"
                onPress={() => setFiltering((shown) => !shown)}
              />
              <EventFiltersSheet
                visible={filtering}
                close={() => setFiltering(false)}
                filters={filters}
                onApply={apply}
                units={units.data}
                groups={groups.data}
                people={people.data}
                self={me ? { id: me.id, name: me.name } : null}
              />
              {searchError ? <Refusal inset>{searchError}</Refusal> : null}
              {!canWrite ? (
                <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }}>
                  {readonly.message ?? 'Read-only: card.write is required to review events.'} Cards
                  and comments remain readable.
                </Txt>
              ) : null}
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
              <Empty icon="checkmark.circle">Nothing waiting under this filter.</Empty>
            )
          }
          ListFooterComponent={
            more ? <Busy label="Older cards…" /> : <View style={{ height: SPACE.xxl }} />
          }
          onEndReachedThreshold={0.5}
          onEndReached={next}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.card }}>
              <MenuLink
                href={{ pathname: '/event/[id]', params: { id: item.event.id } }}
                items={canWrite ? moved.items(item) : []}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.event.type}, ${CARD_ORDER.includes(item.event.reviewStatus) ? item.event.reviewStatus : 'unknown'}`}
                >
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
