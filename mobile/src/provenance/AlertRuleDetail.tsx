// One alert rule, read-only: its condition, units, timing, action kinds and firing history.
import { Stack } from 'expo-router';
import { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import { useLoad, usePoll } from '@/api/hooks';
import type { AlertFiring } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { FIRING_STATUS, LEVEL } from '@/domain/meta';
import {
  actionText,
  alertState,
  conditionText,
  edgesText,
  filterText,
  firingActionsText,
  timingText,
  unitsText,
} from '@/domain/provenance';
import { since, speed } from '@/lib/format';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { Busy, Empty, Group, Inset, ListRow, Page, Pill, Refusal } from '@/ui';
import { ALERT_RULES_NOTE, Fact, ReadOnlyNote } from './parts';

function FiringRow({ firing }: { firing: AlertFiring }) {
  const status = FIRING_STATUS[firing.status];
  return (
    <ListRow
      title={`${firing.unitName} · ${firing.edge === 'start' ? 'Start' : 'End'}`}
      subtitle={[since(firing.at), firingActionsText(firing)].join(' · ')}
      icon={status.icon}
      iconTone={status.tone}
      lines={2}
      chevron={false}
    />
  );
}

export function AlertRuleDetail({ id }: { id: string }) {
  const { measurement } = useSession();
  const reading = useLoad('/v1/alerts/{id}', { params: { id } });
  const firings = usePoll('/v1/alerts/{id}/firings', {
    params: { id },
    query: { page: 1, pageSize: LIMITS.pageSize },
  });
  if (reading.loading) return <Busy label="Finding the alert rule…" />;
  if (!reading.data) {
    const gone = reading.cause instanceof ApiError && reading.cause.status === 404;
    return (
      <RecordMissing fallback={to('alertRules')}>
        {gone
          ? 'This alert rule no longer exists.'
          : readFailure(reading.error ?? 'This alert rule is not on the install.', reading.cause)}
      </RecordMissing>
    );
  }
  const rule = reading.data;
  const level = LEVEL[rule.level];
  const state = alertState(rule.enabled);
  const shown = firings.data?.firings ?? [];
  const total = firings.data?.total ?? 0;
  const activeHours =
    rule.activeFrom || rule.activeTo
      ? `From ${rule.activeFrom ?? 'the start of the day'} to ${
          rule.activeTo ?? 'the end of the day'
        }`
      : null;
  const filterRows = rule.filters.map((filter, at) => ({
    key: `${filter.kind}-${at}`,
    text: filterText(filter, (kmh) => speed(kmh, measurement)),
  }));
  const actionRows = rule.actions.map((action, at) => ({
    key: `${action.kind}-${at}`,
    text: actionText(action),
  }));
  return (
    <Page>
      <Stack.Screen options={{ title: rule.name }} />
      <ReadOnlyNote>{ALERT_RULES_NOTE}</ReadOnlyNote>
      <Group title="Rule">
        <ListRow
          title="Level"
          trailing={<Pill label={level.label} tone={level.tone} />}
          chevron={false}
        />
        <ListRow
          title="State"
          value={state.label}
          icon={rule.enabled ? 'bell.fill' : 'bell.slash.fill'}
          iconTone={state.tone}
          chevron={false}
        />
        <ListRow
          title="Last fired"
          value={rule.lastFiredAt ? since(rule.lastFiredAt) : 'Never fired'}
          chevron={false}
        />
      </Group>
      <Group title="What it watches">
        <Fact title="Condition">
          {conditionText(rule.trigger, (kmh) => speed(kmh, measurement))}
        </Fact>
        {filterRows.map((filter) => (
          <Fact key={filter.key} title="Filter">
            {filter.text}
          </Fact>
        ))}
        <Fact title="Applies to">{unitsText(rule.units)}</Fact>
        <Fact title="Timing">{timingText(rule.timing)}</Fact>
        <Fact title="Fires on">{edgesText(rule.edges)}</Fact>
        {activeHours ? <Fact title="Active hours">{activeHours}</Fact> : null}
      </Group>
      <Group title="Actions" note={rule.actions.length ? undefined : 'This rule has no actions.'}>
        {actionRows.map((action) => (
          <ListRow
            key={action.key}
            title={action.text}
            icon="bolt.fill"
            iconTone="accent"
            chevron={false}
          />
        ))}
      </Group>
      {firings.error ? (
        <Inset>
          <Refusal>{readFailure(firings.error, firings.cause)}</Refusal>
        </Inset>
      ) : null}
      {firings.loading ? (
        <Busy label="Asking the install for this rule's firings…" />
      ) : shown.length === 0 && !firings.error ? (
        <Inset>
          <Empty icon="bell">This rule has not fired yet.</Empty>
        </Inset>
      ) : shown.length > 0 ? (
        <Group
          title="Recent firings"
          note={
            total > shown.length
              ? `Showing the latest ${shown.length} of ${total} firings.`
              : undefined
          }
        >
          {shown.map((firing) => (
            <FiringRow key={firing.id} firing={firing} />
          ))}
        </Group>
      ) : null}
    </Page>
  );
}
