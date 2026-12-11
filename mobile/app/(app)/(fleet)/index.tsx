// The fleet: where it is, and what each unit is doing. The map takes the top of the screen and
// the list the rest, because a phone cannot show both at full size and the list is what gets
// scrolled. The map folds away for anyone who came to read the list.
import { router, Stack } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  FlatList,
  RefreshControl,
  useWindowDimensions,
  View,
} from 'react-native';
import { usePoll } from '@/api/hooks';
import type { Unit } from '@/api/schema';
import { useSession } from '@/api/session';
import { ROLE_LABEL, UNIT_ORDER, UNIT_STATUS } from '@/domain/meta';
import { feel } from '@/lib/feel';
import { km, kmh, since } from '@/lib/format';
import { usePull } from '@/lib/pull';
import { FleetMap } from '@/map';
import { GUTTER, MOTION, SPACE, useTheme } from '@/theme';
import { ask, Busy, Divider, Empty, Icon, ListRow, Refusal, Tap, Txt } from '@/ui';

/** What needs looking at first, and within a status the busiest unit first. */
const ordered = (units: Unit[]): Unit[] =>
  [...units].sort((a, b) => {
    const rank = UNIT_ORDER.indexOf(a.status) - UNIT_ORDER.indexOf(b.status);
    return rank !== 0 ? rank : b.openEvents - a.openEvents || a.name.localeCompare(b.name);
  });

/** What the search field matches on: the three things written on the side of a van. */
const matches = (unit: Unit, needle: string): boolean =>
  [unit.name, unit.plate, unit.model].some((field) => (field ?? '').toLowerCase().includes(needle));

const told = (unit: Unit): string =>
  [
    UNIT_STATUS[unit.status].label,
    unit.status === 'moving' ? kmh(unit.speedKmh) : since(unit.lastSeenAt),
    `${km(unit.distanceTodayKm)} today`,
  ].join(' · ');

// A poll lands every fifteen seconds. Without this the whole list rebuilds each time, so the row
// is told the unit and a callback that never changes, and redraws only when its own unit did.
const UnitRow = memo(function UnitRow({
  unit,
  chosen,
  onSelect,
}: {
  unit: Unit;
  chosen: boolean;
  onSelect: (id: string) => void;
}) {
  const meta = UNIT_STATUS[unit.status];
  return (
    <ListRow
      title={unit.plate ? `${unit.name} · ${unit.plate}` : unit.name}
      subtitle={told(unit)}
      selected={chosen}
      onPress={() => onSelect(unit.id)}
      icon={meta.icon}
      iconTone={meta.tone}
      trailing={
        unit.openEvents > 0 ? (
          <Txt face="subhead" tone="muted" tabular>
            {unit.openEvents}
          </Txt>
        ) : null
      }
    />
  );
});

export default function Fleet() {
  const { me, signOut } = useSession();
  const { c, reduceMotion } = useTheme();
  const { height: screen } = useWindowDimensions();
  const fleet = usePoll('/v1/vehicles');
  const { pulling, pull } = usePull(fleet);
  const [chosen, setChosen] = useState<string | null>(null);
  const [needle, setNeedle] = useState('');
  const [mapOn, setMapOn] = useState(true);

  const units = useMemo(() => {
    const all = ordered(fleet.data?.vehicles ?? []);
    const looking = needle.trim().toLowerCase();
    return looking ? all.filter((unit) => matches(unit, looking)) : all;
  }, [fleet.data, needle]);

  // The map's share of the screen, folded to nothing and back. Height is the one thing that
  // cannot be handed to the native driver, which is why this animation is the only one in the app.
  const tall = Math.round(screen * 0.42);
  const grow = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const to = mapOn ? 1 : 0;
    if (reduceMotion) {
      grow.setValue(to);
      return;
    }
    Animated.timing(grow, {
      toValue: to,
      duration: MOTION.settle,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [mapOn, reduceMotion, grow]);

  const open = useCallback((id: string) => {
    feel.select();
    setChosen(id);
    router.push({ pathname: '/unit/[id]', params: { id } });
  }, []);

  const account = () => {
    ask(
      me ? `${me.name} · ${ROLE_LABEL[me.role]}` : 'This install',
      [{ label: 'Sign out', destructive: true }],
      (at) => {
        if (at === 0) void signOut();
      },
      me?.email,
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: 'Fleet',
          headerLeft: () => (
            <Tap
              onPress={() => setMapOn((on) => !on)}
              label={mapOn ? 'Hide the map' : 'Show the map'}
            >
              <Icon name={mapOn ? 'map.fill' : 'map'} size={20} tone="accent" />
            </Tap>
          ),
          headerRight: () => (
            <Tap onPress={account} label="Account">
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
      <Animated.View
        style={{
          height: grow.interpolate({ inputRange: [0, 1], outputRange: [0, tall] }),
          overflow: 'hidden',
        }}
      >
        <FleetMap units={units} selectedId={chosen} onSelect={setChosen} />
      </Animated.View>
      <View style={{ flex: 1, backgroundColor: c.card }}>
        {fleet.error ? (
          <View style={{ padding: GUTTER }}>
            <Refusal>{fleet.error}</Refusal>
          </View>
        ) : null}
        {fleet.loading ? (
          <Busy label="Asking the install for the fleet…" />
        ) : (
          <FlatList
            data={units}
            keyExtractor={(unit) => unit.id}
            ItemSeparatorComponent={() => <Divider inset={GUTTER} />}
            refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
            keyboardDismissMode="on-drag"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ paddingBottom: SPACE.xxl }}
            ListEmptyComponent={
              <Empty icon={needle.trim() ? 'magnifyingglass' : 'car'}>
                {needle.trim() ? 'No unit goes by that.' : 'No units on this install yet.'}
              </Empty>
            }
            ListFooterComponent={
              units.length > 0 ? (
                <Txt
                  face="footnote"
                  tone="muted"
                  align="center"
                  style={{ paddingVertical: GUTTER }}
                >
                  {units.length} {units.length === 1 ? 'unit' : 'units'}
                </Txt>
              ) : undefined
            }
            renderItem={({ item }) => (
              <UnitRow unit={item} chosen={item.id === chosen} onSelect={open} />
            )}
          />
        )}
      </View>
    </View>
  );
}
