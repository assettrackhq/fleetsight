// When each tachograph download is due, the soonest first: a vehicle unit every 90 days and a driver
// card every 28. Overdue and soon are counted in the chips, and a vehicle opens on a tap.
import { Stack } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import type { TachoDue } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { TACHO_DUE } from '@/domain/meta';
import { go } from '@/flows/go';
import { dayLabel } from '@/lib/format';
import { usePaged, usePaging } from '@/lib/pages';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Chips, Empty, ListRow, Pill, Refusal, RowDivider } from '@/ui';

type Subject = TachoDue['subject'];

const SUBJECTS: { value: Subject; label: string }[] = [
  { value: 'vehicle', label: 'Vehicle units' },
  { value: 'driver', label: 'Driver cards' },
];

function DueRow({ due, zone }: { due: TachoDue; zone?: string }) {
  const state = TACHO_DUE[due.state];
  const notes = [
    due.coveredThrough
      ? `Covered through ${dayLabel(due.coveredThrough, zone)}`
      : 'No download yet',
    due.cardExpired
      ? 'card expired'
      : due.cardExpiresOn
        ? `card expires ${dayLabel(due.cardExpiresOn, zone)}`
        : null,
    due.lockGaps.length > 0 ? `${due.lockGaps.length} foreign lock` : null,
  ];
  return (
    <ListRow
      title={due.name}
      subtitle={notes.filter(Boolean).join(' · ')}
      subtitleTone={due.cardExpired || due.lockGaps.length > 0 ? 'warning' : undefined}
      icon={due.subject === 'vehicle' ? 'truck.box.fill' : 'person.text.rectangle.fill'}
      iconTone={state.tone}
      trailing={<Pill label={`${state.label} ${dayLabel(due.dueOn, zone)}`} tone={state.tone} />}
      onPress={
        due.subject === 'vehicle'
          ? go({ pathname: '/unit/[id]', params: { id: due.id } })
          : undefined
      }
      chevron={due.subject === 'vehicle'}
    />
  );
}

export default function Tacho() {
  const { c } = useTheme();
  const { organizationTimezone } = useSession();
  const [subject, setSubject] = useState<Subject | null>(null);
  const paging = usePaging(subject ?? '');
  const load = usePoll('/v1/tacho/due', {
    query: {
      subject: subject ?? undefined,
      page: String(paging.page),
      pageSize: String(LIMITS.pageSize),
    },
  });
  const { rows, more, pulling, pull, next } = usePaged(
    paging,
    load,
    (answer) => answer.due,
    (due) => `${due.subject}:${due.id}`,
  );

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: 'Tachograph' }} />
      {load.error ? (
        <View style={{ padding: GUTTER }}>
          <Refusal>{load.error}</Refusal>
        </View>
      ) : null}
      {load.loading ? (
        <Busy label="Asking the install when downloads are due…" />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(due) => `${due.subject}:${due.id}`}
          ItemSeparatorComponent={RowDivider}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
          contentInsetAdjustmentBehavior="automatic"
          ListHeaderComponent={
            <View style={{ paddingVertical: SPACE.md }}>
              <Chips choices={SUBJECTS} chosen={subject} onChoose={setSubject} label="Show" />
            </View>
          }
          ListEmptyComponent={
            load.error ? undefined : (
              <Empty icon="calendar.badge.checkmark">Nothing tracked for downloads yet.</Empty>
            )
          }
          ListFooterComponent={
            more ? <Busy label="More due dates…" /> : <View style={{ height: SPACE.xxl }} />
          }
          onEndReachedThreshold={0.5}
          onEndReached={next}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.card }}>
              <DueRow due={item} zone={organizationTimezone} />
            </View>
          )}
        />
      )}
    </View>
  );
}
