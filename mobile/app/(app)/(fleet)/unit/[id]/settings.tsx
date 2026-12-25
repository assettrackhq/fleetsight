// What a unit is called stays separate from its camera preferences, whose save answers stay visible.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { useLoad, useSend } from '@/api/hooks';
import type { Unit } from '@/api/schema';
import { feel } from '@/lib/feel';
import { useBack } from '@/navigation/back';
import { CameraSettings } from '@/settings/CameraSettings';
import { Busy, Button, Group, ListRow, Missing, Page, Refusal, RowField } from '@/ui';

function Form({ unit, canWrite }: { unit: Unit; canWrite: boolean }) {
  const save = useSend('patch', '/v1/vehicles/{id}');
  const [name, setName] = useState(unit.name);
  const [plate, setPlate] = useState(unit.plate ?? '');
  const [vin, setVin] = useState(unit.vin ?? '');
  const back = useBack('/');

  const done = async () => {
    const went = await save.send({
      params: { id: unit.id },
      body: { name: name.trim(), plate: plate.trim(), vin: vin.trim() },
    });
    if (went === null) return feel.refused();
    feel.done();
    back();
  };

  return (
    <Page>
      <Stack.Screen
        options={{
          headerRight: canWrite
            ? () => (
                <Button
                  label="Save"
                  kind="plain"
                  busy={save.busy}
                  disabled={!name.trim()}
                  onPress={() => void done()}
                />
              )
            : undefined,
        }}
      />
      <Group>
        {canWrite ? (
          <>
            <RowField label="Name" value={name} onChangeText={setName} autoCapitalize="words" />
            <RowField
              label="Plate"
              value={plate}
              onChangeText={setPlate}
              autoCapitalize="characters"
            />
            <RowField label="VIN" value={vin} onChangeText={setVin} autoCapitalize="characters" />
          </>
        ) : (
          <>
            <ListRow title="Name" value={unit.name} chevron={false} />
            <ListRow title="Plate" value={unit.plate || 'None'} chevron={false} />
            <ListRow title="VIN" value={unit.vin || 'None'} chevron={false} />
          </>
        )}
      </Group>
      <Refusal inset>{save.error}</Refusal>
      <CameraSettings unit={unit} canWrite={canWrite} />
    </Page>
  );
}

function SettingsForm({ canWrite }: { canWrite: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Read once, not polled: the form's fields are seeded from this answer when it mounts.
  const { data: unit, error, loading } = useLoad('/v1/vehicles/{id}', { params: { id } });
  if (loading) return <Busy label="Asking the install for this unit…" />;
  if (!unit) return <Missing>{error ?? 'This unit is not on the install.'}</Missing>;
  return <Form unit={unit} canWrite={canWrite} />;
}

export default function Settings() {
  const decision = accessDecision(useAccess(), 'settings.write');
  if (decision.state === 'loading') return <Busy label="Reading your access…" />;
  // A denied action removes editing, not the unit's readable camera preferences and health.
  if (decision.state === 'unavailable') return <Missing>{decision.message}</Missing>;
  return <SettingsForm canWrite={decision.state === 'ready'} />;
}
