// What a unit is called stays separate from its camera preferences, whose save answers stay visible.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { useLoad, useSend } from '@/api/hooks';
import type { Unit } from '@/api/schema';
import { feel } from '@/lib/feel';
import { useBack } from '@/navigation/back';
import { CameraSettings } from '@/settings/CameraSettings';
import { Busy, Button, Group, ListRow, Missing, Page, Refusal, RowField } from '@/ui';

function Form({
  unit,
  canWrite,
  draftMounted,
  accessError,
  retryAccess,
}: {
  unit: Unit;
  canWrite: boolean;
  draftMounted: boolean;
  accessError: string | null;
  retryAccess: () => void;
}) {
  const save = useSend('patch', '/v1/vehicles/{id}');
  const [name, setName] = useState(unit.name);
  const [plate, setPlate] = useState(unit.plate ?? '');
  const [vin, setVin] = useState(unit.vin ?? '');
  const writable = useRef(canWrite);
  // Detached callbacks must see the failure before any detached event can use the draft.
  writable.current = canWrite;
  const back = useBack('/');

  const done = async () => {
    if (!writable.current) return;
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
        {canWrite || draftMounted ? (
          <>
            <RowField
              label="Name"
              value={name}
              onChangeText={(next) => {
                if (writable.current) setName(next);
              }}
              autoCapitalize="words"
            />
            <RowField
              label="Plate"
              value={plate}
              onChangeText={(next) => {
                if (writable.current) setPlate(next);
              }}
              autoCapitalize="characters"
            />
            <RowField
              label="VIN"
              value={vin}
              onChangeText={(next) => {
                if (writable.current) setVin(next);
              }}
              autoCapitalize="characters"
            />
          </>
        ) : (
          <>
            <ListRow title="Name" value={unit.name} chevron={false} />
            <ListRow title="Plate" value={unit.plate || 'None'} chevron={false} />
            <ListRow title="VIN" value={unit.vin || 'None'} chevron={false} />
          </>
        )}
      </Group>
      <Refusal inset>{accessError ?? save.error}</Refusal>
      {accessError ? <Button label="Try again" kind="plain" onPress={retryAccess} /> : null}
      <CameraSettings unit={unit} canWrite={canWrite} draftMounted={draftMounted} />
    </Page>
  );
}

function SettingsForm({
  canWrite,
  draftMounted,
  accessError,
  retryAccess,
}: {
  canWrite: boolean;
  draftMounted: boolean;
  accessError: string | null;
  retryAccess: () => void;
}) {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Read once, not polled: the form's fields are seeded from this answer when it mounts.
  const { data: unit, error, loading } = useLoad('/v1/vehicles/{id}', { params: { id } });
  if (loading) return <Busy label="Asking the install for this unit…" />;
  if (!unit) return <Missing>{error ?? 'This unit is not on the install.'}</Missing>;
  return (
    <Form
      unit={unit}
      canWrite={canWrite}
      draftMounted={draftMounted}
      accessError={accessError}
      retryAccess={retryAccess}
    />
  );
}

export default function Settings() {
  const access = useAccess();
  const decision = accessDecision(access, 'settings.write');
  const [opened, setOpened] = useState(decision.state === 'ready');
  if (!opened) {
    if (decision.state === 'loading') return <Busy label="Reading your access…" />;
    // A denied action removes editing, not the unit's readable camera preferences and health.
    if (decision.state === 'unavailable') {
      return (
        <Page>
          <Missing>{decision.message}</Missing>
          <Button label="Try again" kind="plain" onPress={access.reload} />
        </Page>
      );
    }
    if (decision.state === 'ready') setOpened(true);
  }
  return (
    <SettingsForm
      canWrite={decision.state === 'ready'}
      draftMounted={opened}
      accessError={decision.state === 'unavailable' ? decision.message : null}
      retryAccess={access.reload}
    />
  );
}
