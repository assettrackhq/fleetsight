// Tachograph downloads due, soonest first, with subject and state filters that survive a row and
// its detail popping back onto the same stack entry.
import { Stack } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import type { TachoDue } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { TACHO_DUE } from '@/domain/meta';
import { go } from '@/flows/go';
import { usePaged, usePaging } from '@/lib/pages';
import { to } from '@/navigation/routes';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Chips, Empty, ListRow, Pill, Refusal, RowDivider } from '@/ui';
import {
  calendarDay,
  STATE_FILTERS,
  SUBJECT_FILTERS,
  type TachoState,
  type TachoSubject,
} from './labels';

function DueRow({ due }: { due: TachoDue }) {
  const state = TACHO_DUE[due.state];
  const notes = [
    due.coveredThrough
      ? `Covered through ${calendarDay(due.coveredThrough)}`
      : 'No first download yet',
    due.cardExpired
      ? 'Card expired'
      : due.cardExpiresOn
        ? `Card expires ${calendarDay(due.cardExpiresOn)}`
        : null,
    due.lockGaps.length > 0
      ? `${due.lockGaps.length} lock ${due.lockGaps.length === 1 ? 'gap' : 'gaps'}`
      : null,
  ].filter(Boolean);
  return (
    <ListRow
      title={due.name}
      subtitle={notes.join(' · ')}
      subtitleTone={due.cardExpired || due.lockGaps.length > 0 ? 'warning' : undefined}
      icon={due.subject === 'vehicle' ? 'truck.box.fill' : 'person.text.rectangle.fill'}
      iconTone={state.tone}
      trailing={<Pill label={`${state.label} ${calendarDay(due.dueOn)}`} tone={state.tone} />}
      onPress={go(to('tachoDue', { subject: due.subject, id: due.id }))}
    />
  );
}

export function TachoDueList() {
  const { c } = useTheme();
  const [subject, setSubject] = useState<TachoSubject | null>(null);
  const [state, setState] = useState<TachoState | null>(null);
  const paging = usePaging(`${subject ?? ''}|${state ?? ''}`);
  const load = usePoll('/v1/tacho/due', {
    query: {
      subject: subject ?? undefined,
      state: state ?? undefined,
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
  const filtered = subject !== null || state !== null;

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
            <View style={{ gap: SPACE.md, paddingVertical: SPACE.md }}>
              <Chips
                choices={SUBJECT_FILTERS}
                chosen={subject}
                onChoose={setSubject}
                label="Subject"
              />
              <Chips choices={STATE_FILTERS} chosen={state} onChoose={setState} label="State" />
            </View>
          }
          ListEmptyComponent={
            load.error ? undefined : (
              <Empty
                icon={filtered ? 'line.3.horizontal.decrease.circle' : 'calendar.badge.checkmark'}
              >
                {filtered
                  ? 'No downloads match these filters.'
                  : 'No vehicle unit or driver card is tracked yet.'}
              </Empty>
            )
          }
          ListFooterComponent={
            more ? <Busy label="More due dates…" /> : <View style={{ height: SPACE.xxl }} />
          }
          onEndReachedThreshold={0.5}
          onEndReached={next}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.card }}>
              <DueRow due={item} />
            </View>
          )}
        />
      )}
    </View>
  );
}
