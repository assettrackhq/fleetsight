// The map's unit list: the shared worklist with what a person put on its lines, and the editor for
// that above it. The live wall's list only picks units, so it uses the worklist without these.
import { type ComponentProps, useMemo } from 'react';
import type { Me } from '@/api';
import type { Asked } from './actions/SavedCommand';
import { UnitActions } from './actions/UnitActions';
import { LineEditor } from './LineEditor';
import { chosenChips, sensorsOnOffer, useFleetReadings, useLineSensors } from './lines';
import { Worklist } from './Worklist';

type Props = Omit<ComponentProps<typeof Worklist>, 'lines' | 'above' | 'picked' | 'bare'> & {
  me: Me;
  editing: boolean;
  onEditing: (on: boolean) => void;
  /** Opens a unit with one sensor's chart; a null key where the unit has no such sensor. */
  onSensor: (unitId: string, key: string | null) => void;
  /** Asks whether to send a command picked in a line's menu. */
  onCommand: (asked: Asked) => void;
  /** A unit is open in the list's place. Its menus close with it: a sheet left open in a pane that
   *  is not drawn would keep the whole page from being used. */
  away?: boolean;
};

export function UnitList({
  me,
  editing,
  onEditing,
  onSensor,
  onCommand,
  away = false,
  ...list
}: Props) {
  const [keys, setKeys] = useLineSensors();
  const { data, error } = useFleetReadings(keys.length > 0 || editing);
  const offer = useMemo(() => sensorsOnOffer(data), [data]);
  const readings = useMemo(
    () => data && new Map(data.units.map((one) => [one.unitId, one.sensors])),
    [data],
  );
  return (
    <Worklist
      {...list}
      lines={
        away
          ? undefined
          : {
              chips: chosenChips(keys, offer),
              readings,
              error,
              onSensor,
              actions: (unit) => <UnitActions unit={unit} me={me} onCommand={onCommand} />,
            }
      }
      above={
        editing ? (
          <LineEditor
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
