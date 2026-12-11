// The fleet three ways: cameras in a grid, units in a list, units on a map. Every unit opens on a
// tap and offers live, its route, a search near it and its settings on a long press.
import { type Href, Stack } from 'expo-router';
import { type ReactElement, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import { usePoll } from '@/api/hooks';
import type { Unit } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { go } from '@/flows/go';
import { usePull } from '@/lib/pull';
import { FleetMap } from '@/map';
import { UnitTile } from '@/media';
import { GUTTER, LIFT, RADIUS, SPACE, useTheme } from '@/theme';
import {
  Busy,
  Empty,
  Glass,
  Icon,
  type MenuItem,
  MenuLink,
  orderedUnits,
  Refusal,
  RowDivider,
  Segments,
  Tap,
  UnitRow,
  unitMatches,
} from '@/ui';

type Mode = 'grid' | 'list' | 'map';

const MODES = [
  { value: 'grid' as const, label: 'Cameras' },
  { value: 'list' as const, label: 'List' },
  { value: 'map' as const, label: 'Map' },
];

const unitHref = (id: string): Href => ({ pathname: '/unit/[id]', params: { id } });

const unitMenu = (id: string): MenuItem[] => [
  {
    title: 'Live',
    icon: 'video.fill',
    onPress: go({ pathname: '/unit/[id]/live', params: { id } }),
  },
  {
    title: 'Route',
    icon: 'point.topleft.down.to.point.bottomright.curvepath',
    onPress: go({ pathname: '/unit/[id]/track', params: { id } }),
  },
  {
    title: 'Find a moment',
    icon: 'scope',
    onPress: go({ pathname: '/find', params: { unit: id } }),
  },
  {
    title: 'Settings',
    icon: 'gearshape',
    onPress: go({ pathname: '/unit/[id]/settings', params: { id } }),
  },
];

/** A unit's surface, whichever it is: the link opens the unit on a tap and offers the rest on a long press. */
function Held({ unit, children }: { unit: Unit; children: ReactElement }) {
  return (
    <MenuLink href={unitHref(unit.id)} items={unitMenu(unit.id)}>
      <Pressable accessibilityLabel={unit.name}>{children}</Pressable>
    </MenuLink>
  );
}

export default function Fleet() {
  const { c } = useTheme();
  const fleet = usePoll('/v1/vehicles');
  const { pulling, pull } = usePull(fleet);
  const [mode, setMode] = useState<Mode>('grid');
  const [needle, setNeedle] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);

  const units = useMemo(() => {
    const all = orderedUnits(fleet.data?.vehicles ?? []);
    const looking = needle.trim().toLowerCase();
    return looking ? all.filter((unit) => unitMatches(unit, looking)) : all;
  }, [fleet.data, needle]);
  // Live costs each camera's SIM, so only the first few tiles play; the rest show their state.
  const live = useMemo(
    () =>
      new Set(
        units
          .filter((unit) => unit.cameraOnline)
          .slice(0, LIMITS.gridLive)
          .map((unit) => unit.id),
      ),
    [units],
  );
  const picked = units.find((unit) => unit.id === chosen) ?? null;

  const header = (
    <View style={{ paddingHorizontal: GUTTER, paddingVertical: SPACE.sm }}>
      <Segments choices={MODES} chosen={mode} onChoose={setMode} label="How the fleet is shown" />
    </View>
  );
  const empty = (
    <Empty icon={needle.trim() ? 'magnifyingglass' : 'car'}>
      {needle.trim() ? 'No unit goes by that.' : 'No units on this install yet.'}
    </Empty>
  );
  const list = {
    data: units,
    keyExtractor: (unit: Unit) => unit.id,
    refreshControl: <RefreshControl refreshing={pulling} onRefresh={pull} />,
    contentInsetAdjustmentBehavior: 'automatic' as const,
    keyboardDismissMode: 'on-drag' as const,
    ListHeaderComponent: header,
    ListEmptyComponent: empty,
  };

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: 'Fleet',
          // A large title collapses into the bar as a list scrolls; the map does not scroll, so
          // there it would only be a band of empty header over the map.
          headerLargeTitle: mode !== 'map',
          headerRight: () => (
            <Tap onPress={go('/account')} label="Account">
              <Icon name="person.crop.circle" size={22} tone="accent" />
            </Tap>
          ),
          headerSearchBarOptions: {
            placeholder: 'Name, plate or model',
            hideWhenScrolling: false,
            autoCapitalize: 'none',
            onChangeText: (event) => setNeedle(event.nativeEvent.text),
            onCancelButtonPress: () => setNeedle(''),
          },
        }}
      />
      {fleet.error ? (
        <View style={{ padding: GUTTER }}>
          <Refusal>{fleet.error}</Refusal>
        </View>
      ) : null}
      {fleet.loading ? (
        <Busy label="Asking the install for the fleet…" />
      ) : mode === 'map' ? (
        <View style={{ flex: 1 }}>
          {header}
          <FleetMap units={units} selectedId={chosen} onSelect={setChosen} />
          {picked ? (
            <View
              style={{
                position: 'absolute',
                left: GUTTER,
                right: GUTTER,
                bottom: SPACE.xxl * 3,
                ...LIFT,
              }}
            >
              <Glass radius={RADIUS.lg}>
                <Held unit={picked}>
                  <UnitRow unit={picked} />
                </Held>
              </Glass>
            </View>
          ) : null}
        </View>
      ) : mode === 'grid' ? (
        <FlatList
          key="grid"
          {...list}
          numColumns={2}
          columnWrapperStyle={{ gap: SPACE.md, paddingHorizontal: GUTTER }}
          contentContainerStyle={{ gap: SPACE.lg, paddingBottom: SPACE.xxl }}
          renderItem={({ item }) => (
            <View style={{ flex: 1 / 2 }}>
              <Held unit={item}>
                <UnitTile unit={item} live={live.has(item.id)} />
              </Held>
            </View>
          )}
        />
      ) : (
        <FlatList
          key="list"
          {...list}
          ItemSeparatorComponent={RowDivider}
          contentContainerStyle={{ paddingBottom: SPACE.xxl }}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.card }}>
              <Held unit={item}>
                <UnitRow unit={item} />
              </Held>
            </View>
          )}
        />
      )}
    </View>
  );
}
