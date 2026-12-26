// The map's unit list: the shared worklist with the badges a person put on its lines, and the
// editor for those above it. The live wall's list only picks units, so it uses the worklist alone.
import { type ComponentProps, useMemo } from 'react';
import { BadgeEditor } from './BadgeEditor';
import { chosenChips, EVENTS, sensorsOnOffer, useBadges, useFleetReadings } from './badges';
import { Worklist } from './Worklist';

type Props = Omit<ComponentProps<typeof Worklist>, 'lines' | 'above' | 'picked'> & {
  editing: boolean;
  onEditing: (on: boolean) => void;
  /** Opens a unit with one sensor's chart; a null key where the unit has no such sensor. */
  onSensor: (unitId: string, key: string | null) => void;
};

export function UnitList({ editing, onEditing, onSensor, ...list }: Props) {
  const [keys, setKeys] = useBadges();
  const { data, error } = useFleetReadings(editing || keys.some((key) => key !== EVENTS.key));
  const offer = useMemo(() => sensorsOnOffer(data), [data]);
  const readings = useMemo(
    () => data && new Map(data.units.map((one) => [one.unitId, one.sensors])),
    [data],
  );
  return (
    <Worklist
      {...list}
      lines={{ chips: chosenChips(keys, offer), readings, error, onSensor }}
      above={
        editing ? (
          <BadgeEditor
            keys={keys}
            onKeys={setKeys}
            offer={data ? offer : null}
            error={error}
            onDone={() => onEditing(false)}
          />
        ) : null
      }
    />
  );
}
