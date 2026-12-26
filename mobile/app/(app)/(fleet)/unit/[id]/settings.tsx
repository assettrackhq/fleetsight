// A unit's settings: identity and map appearance, trip detection, camera preferences and the
// read-only connection log. Only changed fields travel; a revoked writer keeps every draft visible.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { accessDecision, useAccess } from '@/api/access';
import { useLoad, useSend } from '@/api/hooks';
import type { Unit, UnitPatch } from '@/api/schema';
import { feel } from '@/lib/feel';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { CameraSettings } from '@/settings/CameraSettings';
import { ConnectionSettings } from '@/settings/ConnectionSettings';
import { GeneralSettings } from '@/settings/GeneralSettings';
import {
  applyUnitAnswer,
  type GeneralDraft,
  generalDraft,
  settingsDirty,
  type TripDraft,
  tripDraft,
  unitPatchBody,
} from '@/settings/generalDraft';
import { TripSettings } from '@/settings/TripSettings';
import { ask, Busy, Button, Missing, Page, Refusal } from '@/ui';

function UnitSettingsForm({
  unit,
  canWrite,
  draftMounted,
  accessError,
  retryAccess,
  reloadUnit,
}: {
  unit: Unit;
  canWrite: boolean;
  draftMounted: boolean;
  accessError: string | null;
  retryAccess: () => void;
  reloadUnit: () => void;
}) {
  const save = useSend('patch', '/v1/vehicles/{id}');
  const [base, setBase] = useState(unit);
  const [general, setGeneral] = useState<GeneralDraft>(() => generalDraft(unit));
  const [trip, setTrip] = useState<TripDraft>(() => tripDraft(unit));
  const [localError, setLocalError] = useState<string | null>(null);
  const writable = useRef(canWrite);
  const sending = useRef(false);
  // Detached callbacks must see the failure before any detached event can use the draft.
  writable.current = canWrite;
  const dirty = settingsDirty(base, general, trip);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const seen = useRef(unit);
  useUnsavedChanges(dirty);

  // A fresh server read wins only when no draft is open; an accepted save triggers one reload so
  // a cleared trip value can show the install default the server now answers with.
  useEffect(() => {
    if (unit === seen.current) return;
    seen.current = unit;
    if (dirtyRef.current) return;
    setBase(unit);
    setGeneral(generalDraft(unit));
    setTrip(tripDraft(unit));
  }, [unit]);

  const submit = async (body: UnitPatch) => {
    if (!writable.current || sending.current) return;
    sending.current = true;
    try {
      const answer = await save.send({ params: { id: base.id }, body });
      if (answer === null) return feel.refused();
      const next = applyUnitAnswer(base, answer, body.trip ?? {});
      setBase(next);
      setGeneral(generalDraft(next));
      setTrip(tripDraft(next));
      setLocalError(null);
      feel.done();
      reloadUnit();
    } finally {
      sending.current = false;
    }
  };

  const done = async () => {
    if (!writable.current || sending.current) return;
    const checked = unitPatchBody(base, general, trip);
    if (checked.error) {
      setLocalError(checked.error);
      return;
    }
    setLocalError(null);
    if (Object.keys(checked.body).length === 0) return;
    if (checked.body.ident !== undefined) {
      ask(
        'Change the device ID?',
        [{ label: 'Change device ID' }],
        (at) => {
          if (at === 0) void submit(checked.body);
        },
        'History stays with this unit when its device ID changes.',
      );
      return;
    }
    await submit(checked.body);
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
                  disabled={!dirty}
                  onPress={() => void done()}
                />
              )
            : undefined,
        }}
      />
      <GeneralSettings
        unit={base}
        draft={general}
        onChange={setGeneral}
        canWrite={canWrite}
        draftMounted={draftMounted}
      />
      <TripSettings
        unit={base}
        draft={trip}
        onChange={setTrip}
        canWrite={canWrite}
        draftMounted={draftMounted}
      />
      <Refusal inset>{localError ?? save.error ?? accessError}</Refusal>
      {accessError ? <Button label="Try again" kind="plain" onPress={retryAccess} /> : null}
      <CameraSettings unit={base} canWrite={canWrite} draftMounted={draftMounted} />
      <ConnectionSettings unit={base} />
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
  const {
    data: unit,
    error,
    loading,
    reload: reloadUnit,
  } = useLoad('/v1/vehicles/{id}', { params: { id } });
  if (loading) return <Busy label="Asking the install for this unit…" />;
  if (!unit) return <Missing>{error ?? 'This unit is not on the install.'}</Missing>;
  return (
    <UnitSettingsForm
      unit={unit}
      canWrite={canWrite}
      draftMounted={draftMounted}
      accessError={accessError}
      retryAccess={retryAccess}
      reloadUnit={reloadUnit}
    />
  );
}

export default function Settings() {
  const access = useAccess();
  const decision = accessDecision(access, 'settings.write');
  const [opened, setOpened] = useState(decision.state === 'ready');
  if (!opened) {
    if (decision.state === 'loading') return <Busy label="Reading your access…" />;
    // A denied action removes editing, not the unit's readable settings and connection data.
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
