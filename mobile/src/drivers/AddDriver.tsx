// Adding a driver: the same three fields a person edits later, sent once as a create rather
// than a patch.
import { useState } from 'react';
import { useSend } from '@/api/hooks';
import type { Driver } from '@/api/schema';
import { feel } from '@/lib/feel';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { Button, Group, Inset, Page, Refusal, RowField } from '@/ui';
import { blankDriver, driverBody, driverDirty, driverError } from './drafts';

export function AddDriver({
  onCancel,
  onAdded,
}: {
  onCancel: () => void;
  onAdded: (driver: Driver) => void;
}) {
  const save = useSend('post', '/v1/drivers');
  const [draft, setDraft] = useState(blankDriver);
  const [localError, setLocalError] = useState<string | null>(null);
  const dirty = driverDirty(draft);
  const leave = useUnsavedChanges(dirty);

  const done = async () => {
    const problem = driverError(draft);
    if (problem) {
      setLocalError(problem);
      return;
    }
    setLocalError(null);
    const answer = await save.send({ body: driverBody(draft) });
    if (answer === null) return feel.refused();
    feel.done();
    onAdded(answer);
  };

  return (
    <Page>
      <Group>
        <RowField
          label="Name"
          value={draft.name}
          onChangeText={(name) => setDraft((held) => ({ ...held, name }))}
          autoCapitalize="words"
        />
        <RowField
          label="Employee number"
          value={draft.employeeNumber}
          onChangeText={(employeeNumber) => setDraft((held) => ({ ...held, employeeNumber }))}
          autoCapitalize="characters"
        />
        <RowField
          label="Tracking since"
          value={draft.trackingSince}
          placeholder="YYYY-MM-DD"
          onChangeText={(trackingSince) => setDraft((held) => ({ ...held, trackingSince }))}
        />
      </Group>
      <Refusal inset>{localError ?? save.error}</Refusal>
      <Inset gap={8}>
        <Button
          label="Save driver"
          busy={save.busy}
          disabled={Boolean(driverError(draft))}
          onPress={() => void done()}
        />
        <Button label="Cancel" kind="plain" onPress={() => leave(onCancel)} />
      </Inset>
    </Page>
  );
}
