// The install's alert rules: name, level, enabled state and last firing, opening a read-only rule.
import { Stack } from 'expo-router';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { Alert } from '@/api/schema';
import { LEVEL } from '@/domain/meta';
import { alertState } from '@/domain/provenance';
import { go } from '@/flows/go';
import { since } from '@/lib/format';
import { to } from '@/navigation/routes';
import { Busy, Empty, Group, Inset, ListRow, Page, Refusal } from '@/ui';
import { ALERT_RULES_NOTE, ReadOnlyNote } from './parts';

function RuleRow({ rule }: { rule: Alert }) {
  const level = LEVEL[rule.level];
  const state = alertState(rule.enabled);
  return (
    <ListRow
      title={rule.name}
      subtitle={`${level.label} · ${state.label}`}
      icon="bell.fill"
      iconTone={rule.enabled ? level.tone : 'quiet'}
      value={rule.lastFiredAt ? since(rule.lastFiredAt) : 'Never fired'}
      onPress={go(to('alertRule', { id: rule.id }))}
    />
  );
}

export function AlertRules() {
  const reading = usePoll('/v1/alerts');
  if (reading.loading) return <Busy label="Asking the install for its alert rules…" />;
  const rules = reading.data?.alerts ?? [];
  return (
    <Page>
      <Stack.Screen options={{ title: 'Alert rules' }} />
      <ReadOnlyNote>{ALERT_RULES_NOTE}</ReadOnlyNote>
      {reading.error ? (
        <Inset>
          <Refusal>{readFailure(reading.error, reading.cause)}</Refusal>
        </Inset>
      ) : null}
      {!reading.error && rules.length === 0 ? (
        <Inset>
          <Empty icon="bell.slash">This install has no alert rules.</Empty>
        </Inset>
      ) : null}
      {rules.length > 0 ? (
        <Group title="Rules">
          {rules.map((rule) => (
            <RuleRow key={rule.id} rule={rule} />
          ))}
        </Group>
      ) : null}
    </Page>
  );
}
