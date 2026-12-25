// One driver: the person and current vehicle, identifiers, paged assignments and erasure.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { readFailure } from '@/api/failure';
import { usePoll } from '@/api/hooks';
import type { DriverDetail as Detail } from '@/api/schema';
import { go } from '@/flows/go';
import { RecordMissing } from '@/navigation/RecordMissing';
import { to } from '@/navigation/routes';
import { Busy, Group, ListRow, Page } from '@/ui';
import { DriverAssignments } from './DriverAssignments';
import { DriverErase } from './DriverErase';
import { DriverIdentifiers } from './DriverIdentifiers';
import { DriverPerson } from './DriverPerson';

function Opened({ initial }: { initial: Detail }) {
  const [detail, setDetail] = useState(initial);
  const canWrite = accessDecision(useAccess(), 'drivers.write').state === 'ready';
  // Polling refreshes the record only when the server's answer changed; an equal poll keeps the
  // held object, so a form's draft is not reset every interval.
  useEffect(() => setDetail(initial), [initial]);
  const { driver, current, idents } = detail;

  return (
    <Page>
      <Stack.Screen options={{ title: driver.name }} />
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

export function DriverDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const reading = usePoll('/v1/drivers/{id}', { params: { id } });
  if (reading.error) {
    return (
      <RecordMissing fallback={to('more')}>
        {readFailure(reading.error, reading.cause)}
      </RecordMissing>
    );
  }
  if (!reading.data) return <Busy label="Finding the driver…" />;
  return <Opened key={id} initial={reading.data} />;
}
