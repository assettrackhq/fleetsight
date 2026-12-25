// Where each of a unit's sensors comes from: a shared template, the unit's own definitions or a
// system sensor. A template is named and opens its read-only detail; a gone template says so.
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import { sensorSource, sensorSourceText } from '@/domain/provenance';
import { SENSOR_SYMBOL } from '@/domain/sensors';
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import { Busy, Group, Inset, ListRow, Refusal } from '@/ui';

export function UnitSensorSources({ unitId }: { unitId: string }) {
  const config = usePoll('/v1/vehicles/{id}/sensors/config', { params: { id: unitId } });
  const templates = usePoll('/v1/sensor-templates');
  // A changed unit keeps the previous answer until its own read lands; never show it under another.
  if (config.loading || config.pending) {
    return (
      <Group title="Sensor sources">
        <Inset>
          <Busy label="Asking the install where this unit's sensors come from…" />
        </Inset>
      </Group>
    );
  }
  if (config.error) {
    return (
      <Group title="Sensor sources">
        <Inset>
          <Refusal>{readFailure(config.error, config.cause)}</Refusal>
        </Inset>
      </Group>
    );
  }
  const sensors = config.data?.sensors ?? [];
  if (sensors.length === 0) return null;
  // A failed template list leaves the sensor's own saved template name; say the names may be old.
  const known =
    templates.loading || templates.pending || templates.error ? null : templates.data?.templates;
  return (
    <Group
      title="Sensor sources"
      note="Sensor templates and this unit's sensors are changed in the Routly console."
    >
      {templates.error ? (
        <Inset>
          <Refusal>{readFailure(templates.error, templates.cause)}</Refusal>
        </Inset>
      ) : null}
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
