// The fleet two ways: the map over a list that puts what needs a look first, and cameras in a grid.
// Every unit opens on a tap and offers live, its trips, a search near it and settings on a long press.
import { type Href, Stack } from 'expo-router';
import { type ReactElement, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  SectionList,
  useWindowDimensions,
  View,
} from 'react-native';
import { accessDecision, useAccess } from '@/api/access';
import { useLoad, usePoll } from '@/api/hooks';
import type { Unit } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { fleetSections } from '@/domain/camera';
import { UNIT_STATUS } from '@/domain/meta';
import { go } from '@/flows/go';
import { usePull } from '@/lib/pull';
import { FleetMap } from '@/map';
import { UnitTile } from '@/media';
import { to } from '@/navigation/routes';
import { GUTTER, LIFT, RADIUS, SPACE, useTheme } from '@/theme';
import {
  Busy,
  Chips,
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
  TownsCredit,
  Txt,
  UnitRow,
  unitMatches,
} from '@/ui';

type UnitStatus = Unit['status'];
type Mode = 'map' | 'grid';

const MODES = [
  { value: 'map' as const, label: 'Map' },
  { value: 'grid' as const, label: 'Cameras' },
];

const FILTERS: UnitStatus[] = ['moving', 'idle', 'stopped', 'offline'];

/** The share of the screen the map keeps above the list; the rest scrolls. */
const MAP_SHARE = 0.36;

const unitHref = (id: string): Href => ({ pathname: '/unit/[id]', params: { id } });

const unitMenu = (id: string): MenuItem[] => [
  {
    title: 'Live',
    icon: 'video.fill',
    onPress: go({ pathname: '/unit/[id]/live', params: { id } }),
  },
  {
    title: 'Trips',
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
  const { measurement } = useSession();
  const tall = useWindowDimensions().height;
  const fleet = usePoll('/v1/vehicles');
  const zones = useLoad('/v1/zones');
  const canAdd = accessDecision(useAccess(), 'settings.write').state === 'ready';
  const { pulling, pull } = usePull(fleet);
  const [mode, setMode] = useState<Mode>('map');
  const [needle, setNeedle] = useState('');
  const [status, setStatus] = useState<UnitStatus | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);

  const found = useMemo(() => {
    const all = orderedUnits(fleet.data?.vehicles ?? []);
    const looking = needle.trim().toLowerCase();
    return looking ? all.filter((unit) => unitMatches(unit, looking)) : all;
  }, [fleet.data, needle]);
  const units = useMemo(
    () => (status ? found.filter((unit) => unit.status === status) : found),
    [found, status],
  );
  const sections = useMemo(() => fleetSections(units, (s) => UNIT_STATUS[s].label), [units]);
  const filters = FILTERS.map((value) => ({
    value,
    label: `${UNIT_STATUS[value].label} ${found.filter((unit) => unit.status === value).length}`,
  }));
  // Live costs each camera's SIM, so only the first few tiles play; the rest show their state.
  const live = useMemo(
    () =>
      new Set(
        units
          .filter((unit) => unit.connected)
          .slice(0, LIMITS.gridLive)
          .map((unit) => unit.id),
      ),
    [units],
  );
  const picked = units.find((unit) => unit.id === chosen) ?? null;

  const modes = (
    <View style={{ paddingHorizontal: GUTTER, paddingVertical: SPACE.sm }}>
      <Segments choices={MODES} chosen={mode} onChoose={setMode} label="How the fleet is shown" />
    </View>
  );
  const chips = (
    <View style={{ paddingVertical: SPACE.sm }}>
      <Chips choices={filters} chosen={status} onChoose={setStatus} label="Show units that are" />
    </View>
  );
  const empty =
    fleet.error && fleet.data === null ? undefined : (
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
    ListEmptyComponent: empty,
  };

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: 'Fleet',
          headerLargeTitle: true,
          headerRight: () => (
            <View style={{ flexDirection: 'row', gap: SPACE.lg }}>
              <Tap onPress={go(to('unitSearch'))} label="Search units">
                <Icon name="magnifyingglass" size={21} tone="accent" />
              </Tap>
              {canAdd ? (
                <Tap onPress={go(to('newUnit'))} label="Add unit">
                  <Icon name="plus" size={21} tone="accent" />
                </Tap>
              ) : null}
              <Tap onPress={go('/drivers')} label="Drivers">
                <Icon name="person.2" size={22} tone="accent" />
              </Tap>
              <Tap onPress={go('/account')} label="Account">
                <Icon name="person.crop.circle" size={22} tone="accent" />
              </Tap>
            </View>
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
          <Refusal>
            {fleet.data === null ? fleet.error : `${fleet.error} Showing the last fleet.`}
          </Refusal>
        </View>
      ) : null}
      {fleet.loading ? (
        <Busy label="Asking the install for the fleet…" />
      ) : mode === 'map' ? (
        <SectionList
          sections={sections}
          keyExtractor={(unit) => unit.id}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
          keyboardDismissMode="on-drag"
          stickySectionHeadersEnabled={false}
          contentInsetAdjustmentBehavior="automatic"
          ListHeaderComponent={
            <View>
              {modes}
              <View style={{ height: tall * MAP_SHARE }}>
                <FleetMap
                  units={units}
                  zones={zones.data?.zones}
                  selectedId={chosen}
                  onSelect={setChosen}
                />
                {picked ? (
                  <View
                    style={{
                      position: 'absolute',
                      left: GUTTER,
                      right: GUTTER,
                      top: SPACE.md,
                      ...LIFT,
                    }}
                  >
                    <Glass radius={RADIUS.lg}>
                      <Held unit={picked}>
                        <UnitRow unit={picked} units={measurement} />
                      </Held>
                    </Glass>
                  </View>
                ) : null}
              </View>
              {chips}
            </View>
          }
          ListEmptyComponent={empty}
          ListFooterComponent={TownsCredit}
          ItemSeparatorComponent={RowDivider}
          contentContainerStyle={{ paddingBottom: SPACE.xxl }}
          renderSectionHeader={({ section }) => (
            <Txt
              face="section"
              tone={section.warn ? 'warning' : 'muted'}
              heading
              style={{
                paddingHorizontal: GUTTER * 2,
                paddingTop: SPACE.lg,
                paddingBottom: SPACE.sm,
              }}
            >
              {`${section.title} · ${section.data.length}`}
            </Txt>
          )}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: c.card }}>
              <Held unit={item}>
                <UnitRow unit={item} units={measurement} chosen={item.id === chosen} />
              </Held>
            </View>
          )}
        />
      ) : (
        <FlatList
          key="grid"
          {...list}
          ListHeaderComponent={modes}
          numColumns={2}
          columnWrapperStyle={{ gap: SPACE.md, paddingHorizontal: GUTTER }}
          contentContainerStyle={{ gap: SPACE.lg, paddingBottom: SPACE.xxl }}
          renderItem={({ item }) => (
            <View style={{ flex: 1 / 2 }}>
              <Held unit={item}>
                <UnitTile unit={item} units={measurement} live={live.has(item.id)} />
              </Held>
            </View>
          )}
        />
      )}
    </View>
  );
}
