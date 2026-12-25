// A read-only person, including the identifiers held against their name. Editing belongs elsewhere.
import { Stack, useLocalSearchParams } from 'expo-router';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import { RequireAction } from '@/flows/access';
import { go } from '@/flows/go';
import { dateTime } from '@/lib/format';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { Busy, Empty, Group, ListRow, Page } from '@/ui';

const KINDS = { tacho_card: 'Tachograph card', ibutton: 'iButton', rfid: 'RFID' } as const;
function Driver() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const reading = usePoll('/v1/drivers/{id}', { params: { id } });
  if (reading.error)
    return (
      <RecordMissing fallback={to('more')}>
        {readFailure(reading.error, reading.cause)}
      </RecordMissing>
    );
  if (!reading.data) return <Busy label="Finding the driver…" />;
  const { driver, current, idents } = reading.data;
  return (
    <Page>
      <Stack.Screen options={{ title: driver.name }} />
      <Group title="Person" note="Read-only. Driver identity changes are not part of this app.">
        <ListRow title="Name" value={driver.name} chevron={false} />
        <ListRow title="Employee number" value={driver.employeeNumber || 'None'} chevron={false} />
        <ListRow
          title="Status"
          value={driver.status === 'left' ? 'Left' : 'Active'}
          chevron={false}
        />
        <ListRow
          title="Tracking since"
          value={driver.trackingSince || 'Not recorded'}
          chevron={false}
        />
        {current ? (
          <ListRow
            title="Assigned vehicle"
            value={current.vehicleName}
            icon="car.fill"
            onPress={go(to('unit', { id: current.vehicleId }))}
          />
        ) : (
          <ListRow title="Assigned vehicle" value="Not assigned" chevron={false} />
        )}
      </Group>
      <Group title="Identifiers">
        {idents.length ? (
          idents.map((ident) => (
            <ListRow
              key={ident.id}
              title={KINDS[ident.kind]}
              subtitle={
                ident.expiresOn
                  ? `Expires ${ident.expiresOn}`
                  : ident.validTo
                    ? `Ended ${dateTime(ident.validTo)}`
                    : undefined
              }
              value={ident.value}
              chevron={false}
              lines={2}
            />
          ))
        ) : (
          <Empty icon="person.crop.circle">No identifiers are recorded for this driver.</Empty>
        )}
      </Group>
    </Page>
  );
}
export default function DriverScreen() {
  return (
    <RequireAction action="drivers.read">
      <Driver />
    </RequireAction>
  );
}
