// The install's sensor templates: name, units following it and entries, opening read-only detail.
import { Stack } from 'expo-router';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { SensorTemplate } from '@/api/schema';
import { templateSummary } from '@/domain/provenance';
import { go } from '@/flows/go';
import { to } from '@/navigation/routes';
import { Busy, Empty, Group, Inset, ListRow, Page, Refusal } from '@/ui';
import { ReadOnlyNote, SENSOR_TEMPLATES_NOTE } from './parts';

function TemplateRow({ template }: { template: SensorTemplate }) {
  return (
    <ListRow
      title={template.name}
      subtitle={templateSummary(template)}
      icon="square.stack.3d.up.fill"
      iconTone="accent"
      onPress={go(to('sensorTemplate', { id: template.id }))}
    />
  );
}

export function SensorTemplates() {
  const reading = usePoll('/v1/sensor-templates');
  if (reading.loading) return <Busy label="Asking the install for its sensor templates…" />;
  const templates = reading.data?.templates ?? [];
  return (
    <Page>
      <Stack.Screen options={{ title: 'Sensor templates' }} />
      <ReadOnlyNote>{SENSOR_TEMPLATES_NOTE}</ReadOnlyNote>
      {reading.error ? (
        <Inset>
          <Refusal>{readFailure(reading.error, reading.cause)}</Refusal>
        </Inset>
      ) : null}
      {!reading.error && templates.length === 0 ? (
        <Inset>
          <Empty icon="square.stack.3d.up">This install has no sensor templates.</Empty>
        </Inset>
      ) : null}
      {templates.length > 0 ? (
        <Group title="Templates">
          {templates.map((template) => (
            <TemplateRow key={template.id} template={template} />
          ))}
        </Group>
      ) : null}
    </Page>
  );
}
