// The fleet's drivers by name, each with the vehicle they are assigned to now; a driver at the wheel
// opens that vehicle. The tachograph's due dates are one tap away in the header.
import { Stack } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import type { DriverRow } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { RequireAction } from '@/flows/access';
import { go } from '@/flows/go';
import { useDebounced } from '@/lib/debounced';
import { usePaged, usePaging } from '@/lib/pages';
import { GUTTER, SPACE, useTheme } from '@/theme';
import { Busy, Empty, Icon, ListRow, Refusal, RowDivider, Tap } from '@/ui';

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
      onPress={
        current ? go({ pathname: '/unit/[id]', params: { id: current.vehicleId } }) : undefined
      }
      chevron={current !== null}
    />
  );
}

function DriverList() {
  const { c } = useTheme();
  const [needle, setNeedle] = useState('');
  const q = useDebounced(needle, LIMITS.searchPauseMs).trim() || undefined;
  const paging = usePaging(q ?? '');
  const load = usePoll('/v1/drivers', {
    query: { q, page: String(paging.page), pageSize: String(LIMITS.pageSize) },
  });
  const { rows, more, pulling, pull, next } = usePaged(
    paging,
    load,
    (answer) => answer.drivers,
    (row) => row.driver.id,
  );

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: 'Drivers',
          headerRight: () => (
            <Tap onPress={go('/more/tacho')} label="Tachograph downloads">
              <Icon name="calendar.badge.clock" size={22} tone="accent" />
            </Tap>
          ),
          headerSearchBarOptions: {
            placeholder: 'Name or employee number',
            hideWhenScrolling: false,
            autoCapitalize: 'none',
            onChangeText: (event) => setNeedle(event.nativeEvent.text),
            onCancelButtonPress: () => setNeedle(''),
          },
        }}
      />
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
          ListEmptyComponent={
            load.error ? undefined : (
              <Empty icon={q ? 'magnifyingglass' : 'person.2'}>
                {q ? 'No driver goes by that.' : 'No drivers on this install yet.'}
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
  );
}

export default function Drivers() {
  return (
    <RequireAction action="drivers.read">
      <DriverList />
    </RequireAction>
  );
}
