// One driver: the person and current vehicle, identifiers, paged assignments and erasure.
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { DriverDetail as Detail } from '@/api/schema';
import { go } from '@/flows/go';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { Busy, Group, ListRow, Page, Refusal } from '@/ui';
import { DriverAssignments } from './DriverAssignments';
import { DriverErase } from './DriverErase';
import { DriverIdentifiers } from './DriverIdentifiers';
import { DriverPerson } from './DriverPerson';

function Opened({ initial, error }: { initial: Detail; error: string | null }) {
  const [detail, setDetail] = useState(initial);
  const canWrite = accessDecision(useAccess(), 'drivers.write').state === 'ready';
  // Polling refreshes the record only when the server's answer changed; an equal poll keeps the
  // held object, so a form's draft is not reset every interval.
  useEffect(() => setDetail(initial), [initial]);
  const { driver, current, idents } = detail;

  return (
    <Page>
      <Stack.Screen options={{ title: driver.name }} />
      <Refusal inset>{error}</Refusal>
      <DriverPerson
        driver={driver}
        canWrite={canWrite}
        onChanged={(next) => setDetail((held) => ({ ...held, driver: next }))}
      />
      <Group>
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
      <DriverIdentifiers
        driverId={driver.id}
        idents={idents}
        canWrite={canWrite && driver.erasedAt === null}
        onIdents={(next) => setDetail((held) => ({ ...held, idents: next }))}
      />
      <DriverAssignments driverId={driver.id} canWrite={canWrite && driver.erasedAt === null} />
      {canWrite ? (
        <DriverErase
          driver={driver}
          onErased={(next) => setDetail((held) => ({ ...held, driver: next }))}
        />
      ) : null}
    </Page>
  );
}

export function DriverDetail({ id }: { id: string }) {
  const reading = usePoll('/v1/drivers/{id}', { params: { id }, resetOnKeyChange: true });
  // Pending data belongs to another driver; an error without a first answer remains a missing record.
  if (reading.pending) return <Busy label="Finding the driver…" />;
  if (reading.error && !reading.data) {
    return (
      <RecordMissing fallback={to('more')}>
        {readFailure(reading.error, reading.cause)}
      </RecordMissing>
    );
  }
  if (!reading.data) return <Busy label="Finding the driver…" />;
  return (
    <Opened
      key={id}
      initial={reading.data}
      error={reading.error ? readFailure(reading.error, reading.cause) : null}
    />
  );
}
