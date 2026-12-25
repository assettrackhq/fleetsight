// Where each of a unit's sensors comes from: a shared template, the unit's own definitions or a
// system sensor. A template is named and opens its read-only detail; a gone template says so.
import { usePoll } from '@/api/hooks';
import { sensorSource, sensorSourceText } from '@/domain/provenance';
import { SENSOR_SYMBOL } from '@/domain/sensors';
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import { Group, ListRow } from '@/ui';

export function UnitSensorSources({ unitId }: { unitId: string }) {
  const config = usePoll('/v1/vehicles/{id}/sensors/config', { params: { id: unitId } });
  const templates = usePoll('/v1/sensor-templates');
  const sensors = config.data?.sensors ?? [];
  if (sensors.length === 0) return null;
  const known = templates.data?.templates ?? null;
  return (
    <Group
      title="Sensor sources"
      note="Sensor templates and this unit's sensors are changed in the Routly console."
    >
      {sensors.map((sensor) => {
        const source = sensorSource(sensor, known);
        return (
          <ListRow
            key={sensor.id}
            title={sensor.name}
            subtitle={sensorSourceText(source)}
            icon={SENSOR_SYMBOL[sensor.icon]}
            iconTone={source.kind === 'template' && source.gone ? 'warning' : 'accent'}
            lines={2}
            onPress={
              source.kind === 'template' ? go(to('sensorTemplate', { id: source.id })) : undefined
            }
            chevron={source.kind === 'template'}
          />
        );
      })}
    </Group>
  );
}
