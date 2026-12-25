// Every alert's firings, newest first and grouped by day: which alert, which unit, when, and what its
// actions came to. A firing whose task put a card on the board opens that card.
import { Stack } from 'expo-router';
import { useMemo } from 'react';
import { RefreshControl, SectionList, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import type { AlertFiring } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { FIRING_STATUS } from '@/domain/meta';
import { go } from '@/flows/go';
import { byDay, time } from '@/lib/format';
import { usePaged, usePaging } from '@/lib/pages';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Empty, ListRow, Pill, Refusal, RowDivider, Txt } from '@/ui';

/** The card a task action put on the board, once the job has made it. */
const cardOf = (firing: AlertFiring): string | null => {
  for (const action of firing.actions) {
    const id = action.kind === 'task' ? action.result?.eventId : undefined;
    if (typeof id === 'string') return id;
  }
  return null;
};

/** What a firing's actions came to, worst first: a failure outweighs any number done. */
function outcome(firing: AlertFiring) {
  const { actions } = firing;
  if (actions.some((a) => a.status === 'failed'))
    return <Pill label="Failed" tone="danger" icon="exclamationmark.triangle.fill" />;
  if (actions.some((a) => a.status === 'waiting'))
    return <Pill label="Running" tone="info" icon="hourglass" />;
  const done = actions.filter((a) => a.status === 'done').length;
  return (
    <Txt face="footnote" tone="muted">
      {`${done} of ${actions.length} done`}
    </Txt>
  );
}

function FiringRow({ firing, zone }: { firing: AlertFiring; zone?: string }) {
  const state = FIRING_STATUS[firing.status];
  const card = cardOf(firing);
  return (
    <ListRow
      title={firing.alertName}
      subtitle={[firing.unitName, time(firing.at, zone), firing.edge === 'end' ? 'ended' : null]
        .filter(Boolean)
        .join(' · ')}
      icon={state.icon}
      iconTone={state.tone}
      trailing={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
          {firing.status === 'fired' ? null : (
            <Pill label={state.label} tone={state.tone} icon={state.icon} />
          )}
          {firing.status === 'fired' || firing.actions.length > 0 ? outcome(firing) : null}
        </View>
      }
      onPress={card ? go({ pathname: '/event/[id]', params: { id: card } }) : undefined}
      chevron={card !== null}
    />
  );
}

export default function Firings() {
  const { c } = useTheme();
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const paging = usePaging('firings');
  const load = usePoll('/v1/firings', {
    query: { page: String(paging.page), pageSize: String(LIMITS.pageSize) },
  });
  const { rows, more, pulling, pull, next } = usePaged(
    paging,
    load,
    (answer) => answer.firings,
    (firing) => firing.id,
  );
  const sections = useMemo(() => byDay(rows, (firing) => firing.at, zone), [rows, zone]);

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: 'Alerts' }} />
      {load.error ? (
        <View style={{ padding: GUTTER }}>
          <Refusal>{load.error}</Refusal>
        </View>
      ) : null}
      {load.loading ? (
        <Busy label="Asking the install for its alerts…" />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(firing) => firing.id}
          ItemSeparatorComponent={RowDivider}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
          contentInsetAdjustmentBehavior="automatic"
          stickySectionHeadersEnabled={false}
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
            load.error ? undefined : <Empty icon="bell.slash">No alert has fired yet.</Empty>
          }
          ListFooterComponent={
            more ? <Busy label="Older firings…" /> : <View style={{ height: SPACE.xxl }} />
          }
          onEndReachedThreshold={0.5}
          onEndReached={next}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.card }}>
              <FiringRow firing={item} zone={zone} />
            </View>
          )}
        />
      )}
    </View>
  );
}
