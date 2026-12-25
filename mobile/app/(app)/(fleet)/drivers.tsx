// The fleet's drivers by name, each with the vehicle they are assigned to now; a driver opens
// their record. Search, status filtering and paging stay on the contract's typed GET.
import { Stack } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { accessDecision, useAccess } from '@/api/access';
import { usePoll } from '@/api/hooks';
import type { DriverRow } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { AddDriver } from '@/drivers/AddDriver';
import { driverListQuery, STATUS_FILTERS, type StatusFilter } from '@/drivers/labels';
import { RequireAction } from '@/flows/access';
import { go } from '@/flows/go';
import { useDebounced } from '@/lib/debounced';
import { usePaged, usePaging } from '@/lib/pages';
import { to } from '@/navigation/routes';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Empty, Icon, ListRow, Refusal, Row, RowDivider, Segments, Tap } from '@/ui';

function DriverItem({ row }: { row: DriverRow }) {
  const { driver, current } = row;
  return (
    <ListRow
      title={driver.name}
      subtitle={
        [driver.employeeNumber, driver.status === 'left' ? 'Left' : null]
          .filter(Boolean)
          .join(' · ') || undefined
      }
      icon="person.fill"
      iconTone={current ? 'success' : 'quiet'}
      value={current?.vehicleName ?? 'Not assigned'}
      onPress={go(to('driver', { id: driver.id }))}
    />
  );
}

function DriverList() {
  const { c } = useTheme();
  const canWrite = accessDecision(useAccess(), 'drivers.write').state === 'ready';
  const [adding, setAdding] = useState(false);
  const [needle, setNeedle] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const q = useDebounced(needle, LIMITS.searchPauseMs).trim() || undefined;
  const paging = usePaging(`${q ?? ''}|${status}`);
  const load = usePoll('/v1/drivers', {
    query: driverListQuery(q, status, paging.page, LIMITS.pageSize),
  });
  const { rows, more, pulling, pull, next } = usePaged(
    paging,
    load,
    (answer) => answer.drivers,
    (row) => row.driver.id,
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: adding ? 'Add driver' : 'Drivers',
          headerRight: adding
            ? undefined
            : () => (
                <Row gap={SPACE.lg}>
                  {canWrite ? (
                    <Tap onPress={() => setAdding(true)} label="Add driver">
                      <Icon name="plus" size={22} tone="accent" />
                    </Tap>
                  ) : null}
                  <Tap onPress={go(to('tachograph'))} label="Tachograph downloads">
                    <Icon name="calendar.badge.clock" size={22} tone="accent" />
                  </Tap>
                </Row>
              ),
          headerSearchBarOptions: adding
            ? undefined
            : {
                placeholder: 'Name or employee number',
                hideWhenScrolling: false,
                autoCapitalize: 'none',
                onChangeText: (event) => setNeedle(event.nativeEvent.text),
                onCancelButtonPress: () => setNeedle(''),
              },
        }}
      />
      {adding ? (
        <AddDriver
          onCancel={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            paging.restart();
            load.reload();
          }}
        />
      ) : (
        <View style={{ flex: 1 }}>
          {load.error ? (
            <View style={{ padding: GUTTER }}>
              <Refusal>{load.error}</Refusal>
            </View>
          ) : null}
          {load.loading ? (
            <Busy label="Asking the install for its drivers…" />
          ) : (
            <FlatList
              data={rows}
              keyExtractor={(row) => row.driver.id}
              ItemSeparatorComponent={RowDivider}
              refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
              contentInsetAdjustmentBehavior="automatic"
              keyboardDismissMode="on-drag"
              ListHeaderComponent={
                <View style={{ paddingHorizontal: GUTTER, paddingBottom: SPACE.md }}>
                  <Segments
                    choices={STATUS_FILTERS}
                    chosen={status}
                    onChoose={setStatus}
                    label="Driver status"
                  />
                </View>
              }
              ListEmptyComponent={
                load.error ? undefined : (
                  <Empty icon={q || status !== 'all' ? 'magnifyingglass' : 'person.2'}>
                    {q || status !== 'all'
                      ? 'No driver matches.'
                      : 'No drivers on this install yet.'}
                  </Empty>
                )
              }
              ListFooterComponent={
                more ? <Busy label="More drivers…" /> : <View style={{ height: SPACE.xxl }} />
              }
              onEndReachedThreshold={0.5}
              onEndReached={next}
              renderItem={({ item }) => (
                <View style={{ backgroundColor: c.card }}>
                  <DriverItem row={item} />
                </View>
              )}
            />
          )}
        </View>
      )}
    </>
  );
}

export default function Drivers() {
  return (
    <RequireAction action="drivers.read">
      <DriverList />
    </RequireAction>
  );
}
