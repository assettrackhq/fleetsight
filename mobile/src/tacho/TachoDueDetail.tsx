// One due date explained: when tracking began, what the last download covered, the estimate and
// the card's expiry, then every foreign lock gap on a vehicle unit.
import { Stack } from 'expo-router';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { TachoDue } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { TACHO_DUE } from '@/domain/meta';
import { go } from '@/flows/go';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { Busy, Group, ListRow, Page, Pill, Refusal } from '@/ui';
import { calendarDay, isSubject, lockGapText } from './labels';

function Opened({ due, error }: { due: TachoDue; error: string | null }) {
  const { readerTimezone } = useSession();
  const canOpenDriver = accessDecision(useAccess(), 'drivers.read').state === 'ready';
  const state = TACHO_DUE[due.state];
  const subjectHref =
    due.subject === 'vehicle'
      ? to('unit', { id: due.id })
      : canOpenDriver
        ? to('driver', { id: due.id })
        : null;
  const showCard = due.subject === 'driver' || due.cardExpiresOn !== null || due.cardExpired;

  return (
    <Page>
      <Stack.Screen options={{ title: due.name }} />
      <Refusal inset>{error}</Refusal>
      <Group
        title={due.subject === 'vehicle' ? 'Vehicle unit' : 'Driver card'}
        note={
          due.subject === 'driver' && !canOpenDriver
            ? 'Opening the driver screen needs drivers.read.'
            : undefined
        }
      >
        <ListRow
          title={due.name}
          subtitle={due.subject === 'vehicle' ? 'Vehicle unit' : 'Driver card'}
          icon={due.subject === 'vehicle' ? 'truck.box.fill' : 'person.text.rectangle.fill'}
          iconTone={state.tone}
          trailing={<Pill label={state.label} tone={state.tone} />}
          onPress={subjectHref ? go(subjectHref) : undefined}
          chevron={Boolean(subjectHref)}
        />
      </Group>
      <Group
        title="Schedule"
        note="Due dates are estimates from tracking start or the last covered download. With no download yet, the count starts from tracking start."
      >
        <ListRow title="Tracked from" value={calendarDay(due.trackedFrom)} chevron={false} />
        <ListRow
          title="Covered through"
          value={due.coveredThrough ? calendarDay(due.coveredThrough) : 'No first download'}
          chevron={false}
        />
        <ListRow title="Estimated due date" value={calendarDay(due.dueOn)} chevron={false} />
        {showCard ? (
          <ListRow
            title="Card expiry"
            subtitle={due.cardExpired ? 'Expired' : undefined}
            value={due.cardExpiresOn ? calendarDay(due.cardExpiresOn) : 'Not recorded'}
            trailing={due.cardExpired ? <Pill label="Expired" tone="danger" /> : undefined}
            chevron={false}
          />
        ) : null}
      </Group>
      <Group
        title="Lock gaps"
        note="Company locks on the unit by a card this fleet has not downloaded with."
      >
        {due.lockGaps.length === 0 ? (
          <ListRow title="No foreign lock gaps" chevron={false} />
        ) : (
          due.lockGaps.map((gap, index) => (
            <ListRow
              // biome-ignore lint/suspicious/noArrayIndexKey: lock gaps have no id and identical gaps can repeat, so the server's order is the list
              key={`${gap.companyName}:${gap.lockIn ?? ''}:${gap.lockOut ?? ''}:${index}`}
              title={gap.companyName}
              subtitle={lockGapText(gap, readerTimezone ?? undefined)}
              chevron={false}
            />
          ))
        )}
      </Group>
    </Page>
  );
}

export function TachoDueDetail({ subject, id }: { subject: string; id: string }) {
  const reading = usePoll('/v1/tacho/due', {
    query: { page: '1', pageSize: String(LIMITS.pageSize) },
    resetOnKeyChange: true,
  });
  const wanted = isSubject(subject) ? subject : null;
  const due =
    wanted === null
      ? undefined
      : reading.data?.due.find((entry) => entry.id === id && entry.subject === wanted);
  if (reading.pending) return <Busy label="Asking the install when this download is due…" />;
  if (!due) {
    if (reading.error && !reading.data) {
      return (
        <RecordMissing fallback={to('tachograph')}>
          {readFailure(reading.error, reading.cause)}
        </RecordMissing>
      );
    }
    if (!reading.data) return <Busy label="Asking the install when this download is due…" />;
    const notTracked = 'This download is not tracked on this install.';
    return <RecordMissing fallback={to('tachograph')}>{notTracked}</RecordMissing>;
  }
  return (
    <Opened
      key={`${due.subject}:${due.id}`}
      due={due}
      error={reading.error ? readFailure(reading.error, reading.cause) : null}
    />
  );
}
