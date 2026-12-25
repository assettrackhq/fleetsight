// A new unit stays in this form until the server accepts it; its 201 is a VehicleRow with no
// position, so opening it reads the unit afresh instead of inventing a place on the fleet.
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { accessDecision, useAccess } from '@/api/access';
import { useSend } from '@/api/hooks';
import { feel } from '@/lib/feel';
import { useBack } from '@/navigation/back';
import { to } from '@/navigation/routes';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { CAMERA_COUNTS, CameraCountPicker } from '@/settings/CameraCountPicker';
import { ask, Busy, Button, Group, Inset, ListRow, Missing, Page, Refusal, RowField } from '@/ui';
import {
  blankNewUnit,
  newUnitBody,
  newUnitDirty,
  newUnitError,
  PROTOCOL_NAMES,
  UNIT_PROTOCOLS,
} from './drafts';

function NewUnitForm({
  canWrite,
  accessError,
  retryAccess,
}: {
  canWrite: boolean;
  accessError: string | null;
  retryAccess: () => void;
}) {
  const save = useSend('post', '/v1/vehicles');
  const [draft, setDraft] = useState(blankNewUnit);
  const [localError, setLocalError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  // State feedback lands after a render; this reference stops a second tap in the same frame.
  const sending = useRef(false);
  const writable = useRef(canWrite);
  // Publish the current right before any old event can run, not from a later passive effect.
  writable.current = canWrite;
  const back = useBack(to('fleet'));
  const leave = useUnsavedChanges(created === null && newUnitDirty(draft));

  // The accepted form is no longer unsaved: let the guard drop before replacing the route.
  useEffect(() => {
    if (created !== null) router.replace(to('unit', { id: created }));
  }, [created]);

  const change = (next: (held: typeof draft) => typeof draft) => {
    if (writable.current) setDraft(next);
  };

  const chooseChannels = (next: number | null) => {
    if (!writable.current) return;
    setDraft((held) => ({ ...held, cameraChannels: next }));
    setPicking(false);
  };

  const pickChannels = () => {
    if (!writable.current) return;
    if (Platform.OS !== 'ios') {
      feel.tap();
      setPicking(true);
      return;
    }
    ask(
      'Camera channels',
      [{ label: 'No camera' }, ...CAMERA_COUNTS.map((n) => ({ label: String(n) }))],
      (at) => {
        if (at !== null) chooseChannels(at === 0 ? null : at);
      },
      'Choose from 1 to 16 channels, or no camera.',
    );
  };

  const done = async () => {
    if (!writable.current || sending.current) return;
    const checked = newUnitBody(draft);
    if (!checked.body) {
      setLocalError(checked.error);
      return;
    }
    setLocalError(null);
    sending.current = true;
    let accepted = false;
    try {
      const answer = await save.send({ body: checked.body });
      if (answer === null) return feel.refused();
      feel.done();
      accepted = true;
      setCreated(answer.id);
    } finally {
      // An accepted form never sends again while the route replace is in flight.
      if (!accepted) sending.current = false;
    }
  };

  const channels =
    draft.cameraChannels === undefined
      ? 'Default'
      : draft.cameraChannels === null
        ? 'No camera'
        : String(draft.cameraChannels);

  return (
    <Page>
      <Group>
        <RowField
          label="Name"
          value={draft.name}
          onChangeText={(name) => change((held) => ({ ...held, name }))}
          autoCapitalize="words"
        />
        <RowField
          label="Device ID"
          value={draft.ident}
          onChangeText={(ident) => change((held) => ({ ...held, ident }))}
          autoCapitalize="characters"
        />
        <RowField
          label="Plate"
          value={draft.plate}
          onChangeText={(plate) => change((held) => ({ ...held, plate }))}
          autoCapitalize="characters"
        />
        <RowField
          label="Model"
          value={draft.model}
          onChangeText={(model) => change((held) => ({ ...held, model }))}
          autoCapitalize="words"
        />
      </Group>
      <Group title="Protocol" note="Optional; the server recognises the device ID when left out.">
        <ListRow
          title="Not specified"
          value={draft.protocol === undefined ? 'Current' : undefined}
          onPress={() => change((held) => ({ ...held, protocol: undefined }))}
          chevron={false}
        />
        {UNIT_PROTOCOLS.map((protocol) => (
          <ListRow
            key={protocol}
            title={PROTOCOL_NAMES[protocol]}
            value={draft.protocol === protocol ? 'Current' : undefined}
            onPress={() => change((held) => ({ ...held, protocol }))}
            chevron={false}
          />
        ))}
      </Group>
      <Group title="Camera">
        <ListRow title="Camera channels" value={channels} onPress={pickChannels} chevron />
      </Group>
      {picking ? (
        <CameraCountPicker
          selected={draft.cameraChannels}
          onSelect={chooseChannels}
          onCancel={() => setPicking(false)}
        />
      ) : null}
      <Refusal inset>{accessError ?? localError ?? save.error}</Refusal>
      {accessError ? <Button label="Try again" kind="plain" onPress={retryAccess} /> : null}
      <Inset gap={8}>
        <Button
          label="Add unit"
          busy={save.busy}
          disabled={!canWrite || Boolean(newUnitError(draft))}
          onPress={() => void done()}
        />
        <Button label="Cancel" kind="plain" onPress={() => leave(back)} />
      </Inset>
    </Page>
  );
}

export default function NewUnitScreen() {
  const access = useAccess();
  const decision = accessDecision(access, 'settings.write');
  const [opened, setOpened] = useState(decision.state === 'ready');
  if (!opened) {
    if (decision.state === 'loading') return <Busy label="Reading your access…" />;
    if (decision.state === 'unavailable') {
      return (
        <Page>
          <Missing>{decision.message}</Missing>
          <Button label="Try again" kind="plain" onPress={access.reload} />
        </Page>
      );
    }
    if (decision.state !== 'ready') return <Missing>{decision.message}</Missing>;
    setOpened(true);
  }
  return (
    <NewUnitForm
      canWrite={decision.state === 'ready'}
      accessError={decision.state === 'unavailable' ? decision.message : null}
      retryAccess={access.reload}
    />
  );
}
