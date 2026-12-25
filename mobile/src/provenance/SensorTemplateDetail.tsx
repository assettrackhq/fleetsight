// One sensor template, read-only: what it defines and how many units follow it. The contract has
// no single-template GET, so the template is named from the install's own template list.
import { Stack } from 'expo-router';
import { readFailure } from '@/api/failure';
import { useLoad } from '@/api/hooks';
import type { SensorTemplate } from '@/api/schema';
import { sensorTypeText, templateSummary } from '@/domain/provenance';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { Busy, Empty, Group, Inset, ListRow, Page } from '@/ui';
import { Fact, ReadOnlyNote, SENSOR_TEMPLATES_NOTE } from './parts';

export function SensorTemplateDetail({ id }: { id: string }) {
  const reading = useLoad('/v1/sensor-templates');
  if (reading.loading) return <Busy label="Finding the sensor template…" />;
  if (reading.error) {
    return (
      <RecordMissing fallback={to('sensorTemplates')}>
        {readFailure(reading.error, reading.cause)}
      </RecordMissing>
    );
  }
  const template: SensorTemplate | undefined = reading.data?.templates.find((one) => one.id === id);
  if (!template) {
    const gone = 'This sensor template no longer exists.';
    return <RecordMissing fallback={to('sensorTemplates')}>{gone}</RecordMissing>;
  }
  return (
    <Page>
      <Stack.Screen options={{ title: template.name }} />
      <ReadOnlyNote>{SENSOR_TEMPLATES_NOTE}</ReadOnlyNote>
      <Group title="Template">
        <Fact title="Name">{template.name}</Fact>
        <Fact title="Used by">{templateSummary(template)}</Fact>
      </Group>
      {template.entries.length === 0 ? (
        <Inset>
          <Empty icon="square.stack.3d.up">This template defines no sensors yet.</Empty>
        </Inset>
      ) : (
        <Group title="Entries">
          {template.entries.map((entry) => (
            <ListRow
              key={entry.id}
              title={entry.name}
              subtitle={[sensorTypeText(entry.type), entry.unit, entry.formulas.join(', ')]
                .filter(Boolean)
                .join(' · ')}
              icon="sensor.fill"
              iconTone="accent"
              lines={2}
              chevron={false}
            />
          ))}
        </Group>
      )}
    </Page>
  );
}
