// A unit as a list row and the order the fleet is read in. A poll lands every few seconds, so the
// row is memoised: it redraws when its own unit changed and not when a neighbour did.
import { memo } from 'react';
import { View } from 'react-native';
import type { Measurement, Unit } from '@/api/schema';
import { cameraLine } from '@/domain/camera';
import { UNIT_ORDER, UNIT_STATUS } from '@/domain/meta';
import { distance, duration, since, speed } from '@/lib/format';
import { SPACE, type Tone } from '@/theme';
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
export const unitNow = (unit: Unit, units: Measurement, brief = false): string =>
  [
    UNIT_STATUS[unit.status].label,
    unit.status === 'moving' ? speed(unit.position.speed, units) : since(unit.lastSeenAt),
    brief ? null : `${distance(unit.distanceTodayKm, units)} today`,
  ]
    .filter(Boolean)
    .join(' · ');

/** The figure a row ends on: the speed while moving, how long otherwise. */
const unitFigure = (unit: Unit, units: Measurement): { text: string; tone: Tone } => {
  if (unit.status === 'moving') return { text: speed(unit.position.speed, units), tone: 'success' };
  if (unit.status === 'idle') return { text: duration(unit.stateMs), tone: 'warning' };
  if (unit.status === 'offline') return { text: since(unit.lastSeenAt), tone: 'quiet' };
  return { text: UNIT_STATUS.stopped.label, tone: 'info' };
};

export const UnitRow = memo(function UnitRow({
  unit,
  units,
  chosen = false,
  onPress,
}: {
  unit: Unit;
  units: Measurement;
  chosen?: boolean;
  onPress?: () => void;
}) {
  const meta = UNIT_STATUS[unit.status];
  const figure = unitFigure(unit, units);
  const reason = cameraLine(unit, since);
  return (
    <ListRow
      title={unitTitle(unit)}
      subtitle={reason ?? unit.address ?? unitNow(unit, units)}
      subtitleTone={reason ? 'warning' : undefined}
      selected={chosen}
      onPress={onPress}
      icon={meta.icon}
      iconTone={meta.tone}
      trailing={
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Txt face="subhead" weight="600" tone={figure.tone} tabular numberOfLines={1}>
            {figure.text}
          </Txt>
          {unit.openEvents > 0 ? (
            <View
              accessible
              accessibilityLabel={`${unit.openEvents} open events`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}
            >
              <Icon name="bell.fill" size={11} tone="faint" />
              <Txt face="caption" tone="muted" tabular>
                {unit.openEvents}
              </Txt>
            </View>
          ) : null}
        </View>
      }
    />
  );
});
