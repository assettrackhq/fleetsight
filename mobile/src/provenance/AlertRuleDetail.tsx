// One alert rule, read-only: its condition, units, timing, action kinds and firing history.
import { Stack } from 'expo-router';
import { ApiError } from '@/api/client';
import { readFailure } from '@/api/failure';
import { useLoad, usePoll } from '@/api/hooks';
import type { AlertFiring, AlertFirings } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { FIRING_STATUS, LEVEL } from '@/domain/meta';
import {
  actionText,
  activeRangeText,
  alertState,
  conditionText,
  edgesText,
  filterText,
  firingActionsText,
  timingText,
  unitsText,
} from '@/domain/provenance';
import { dateTime, since, speed } from '@/lib/format';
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
  const { measurement, readerTimezone } = useSession();
  const reading = useLoad('/v1/alerts/{id}', { params: { id } });
  const firings = usePoll('/v1/alerts/{id}/firings', {
    params: { id },
    query: { page: 1, pageSize: LIMITS.pageSize },
  });
  // The hooks keep the previous answer across a parameter change and after a failed new read, so
  // show only an answer for this rule: pending first, then the new read's error, then its data.
  if (reading.loading || reading.pending) return <Busy label="Finding the alert rule…" />;
  if (reading.error) {
    const gone = reading.cause instanceof ApiError && reading.cause.status === 404;
    return (
      <RecordMissing fallback={to('alertRules')}>
        {gone ? 'This alert rule no longer exists.' : readFailure(reading.error, reading.cause)}
      </RecordMissing>
    );
  }
  if (!reading.data || reading.data.id !== id) {
    return <Busy label="Finding the alert rule…" />;
  }
  const rule = reading.data;
  const level = LEVEL[rule.level];
  const state = alertState(rule.enabled);
  const forThisRule = (answer: AlertFirings | null): AlertFirings | null =>
    answer?.firings.every((firing) => firing.alertId === id) ? answer : null;
  const firingAnswer =
    firings.loading || firings.pending || firings.error ? null : forThisRule(firings.data);
  const shown = firingAnswer?.firings ?? [];
  const total = firingAnswer?.total ?? 0;
  const zone = readerTimezone ?? undefined;
  const activeRange = activeRangeText(rule.activeFrom, rule.activeTo, (iso) => dateTime(iso, zone));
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
        {activeRange ? <Fact title="Active period">{activeRange}</Fact> : null}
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
      {firings.loading || firings.pending ? (
        <Busy label="Asking the install for this rule's firings…" />
      ) : firings.error ? (
        <Inset>
          <Refusal>{readFailure(firings.error, firings.cause)}</Refusal>
        </Inset>
      ) : !firingAnswer ? (
        <Busy label="Asking the install for this rule's firings…" />
      ) : shown.length === 0 ? (
        <Inset>
          <Empty icon="bell">This rule has not fired yet.</Empty>
        </Inset>
      ) : (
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
      )}
    </Page>
  );
}
