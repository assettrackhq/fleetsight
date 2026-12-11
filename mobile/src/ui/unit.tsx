// A unit as a list row and the order the fleet is read in. A poll lands every few seconds, so the
// row is memoised: it redraws when its own unit changed and not when a neighbour did.
import { memo } from 'react';
import { View } from 'react-native';
import type { Unit } from '@/api/schema';
import { UNIT_ORDER, UNIT_STATUS } from '@/domain/meta';
import { km, kmh, since } from '@/lib/format';
import { SPACE } from '@/theme';
import { Txt } from './base';
import { Icon } from './icon';
import { ListRow } from './rows';

/** What needs looking at first, and within a status the busiest unit first. */
export const orderedUnits = (units: Unit[]): Unit[] =>
  [...units].sort((a, b) => {
    const rank = UNIT_ORDER.indexOf(a.status) - UNIT_ORDER.indexOf(b.status);
    return rank !== 0 ? rank : b.openEvents - a.openEvents || a.name.localeCompare(b.name);
  });

/** What a search matches on: the three things written on the side of a van. */
export const unitMatches = (unit: Unit, needle: string): boolean =>
  [unit.name, unit.plate, unit.model].some((field) => (field ?? '').toLowerCase().includes(needle));

export const unitTitle = (unit: Unit): string =>
  unit.plate ? `${unit.name} · ${unit.plate}` : unit.name;

/** What the unit is doing; `brief` leaves off the day's distance, for a tile half a row wide. */
export const unitNow = (unit: Unit, brief = false): string =>
  [
    UNIT_STATUS[unit.status].label,
    unit.status === 'moving' ? kmh(unit.speedKmh) : since(unit.lastSeenAt),
    brief ? null : `${km(unit.distanceTodayKm)} today`,
  ]
    .filter(Boolean)
    .join(' · ');

export const UnitRow = memo(function UnitRow({
  unit,
  chosen = false,
  onPress,
}: {
  unit: Unit;
  chosen?: boolean;
  onPress?: () => void;
}) {
  const meta = UNIT_STATUS[unit.status];
  return (
    <ListRow
      title={unitTitle(unit)}
      subtitle={unitNow(unit)}
      selected={chosen}
      onPress={onPress}
      icon={meta.icon}
      iconTone={meta.tone}
      trailing={
        unit.openEvents > 0 ? (
          <View
            accessible
            accessibilityLabel={`${unit.openEvents} open events`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}
          >
            <Icon name="bell.fill" size={12} tone="faint" />
            <Txt face="subhead" tone="muted" tabular>
              {unit.openEvents}
            </Txt>
          </View>
        ) : null
      }
    />
  );
});
