// The person section of a driver: read-only without drivers.write, otherwise fields sent as only
// the changes, plus the one-way change to having left.
import { useEffect, useReducer, useState } from 'react';
import { useSend } from '@/api/hooks';
import type { Driver, DriverPatch } from '@/api/schema';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { dateTime } from '@/lib/format';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { Button, Group, Inset, ListRow, Refusal, RowField } from '@/ui';
import { driverDirty, driverDraft, driverError, driverPatch, driverPersonReducer } from './drafts';
import { STATUS_LABELS } from './labels';

export function DriverPerson({
  driver,
  canWrite,
  onChanged,
}: {
  driver: Driver;
  canWrite: boolean;
  onChanged: (driver: Driver) => void;
}) {
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const save = useSend('patch', '/v1/drivers/{id}');
  const [{ base, draft }, change] = useReducer(driverPersonReducer, {
    base: driver,
    draft: driverDraft(driver),
  });
  const [localError, setLocalError] = useState<string | null>(null);
  const writable = canWrite && driver.erasedAt === null;
  const dirty = writable && driverDirty(draft, base);
  useUnsavedChanges(dirty);

  // Reconcile clean edits too: the latest held response wins when a person undoes local typing.
  useEffect(() => change({ kind: 'refresh', driver, draft }), [driver, draft]);

  const write = async (body: DriverPatch) => {
    const answer = await save.send({ params: { id: driver.id }, body });
    if (answer === null) {
      feel.refused();
      return null;
    }
    feel.done();
    setLocalError(null);
    change({ kind: 'adopt', driver: answer });
    onChanged(answer);
    return answer;
  };

  const saveDetails = async () => {
    const problem = driverError(draft);
    if (problem) return setLocalError(problem);
    const patch = driverPatch(draft, base);
    if (!patch) {
      setLocalError(null);
      return;
    }
    setLocalError(null);
    await write(patch);
  };

  const markLeft = async () => {
    setLocalError(null);
    await write({ status: 'left' });
  };

  return (
    <>
      <Group title="Person">
        {writable ? (
          <>
            <RowField
              label="Name"
              value={draft.name}
              onChangeText={(name) => change({ kind: 'edit', draft: { ...draft, name } })}
              autoCapitalize="words"
            />
            <RowField
              label="Employee number"
              value={draft.employeeNumber}
              onChangeText={(employeeNumber) =>
                change({ kind: 'edit', draft: { ...draft, employeeNumber } })
              }
              autoCapitalize="characters"
            />
            <RowField
              label="Tracking since"
              value={draft.trackingSince}
              placeholder="YYYY-MM-DD"
              onChangeText={(trackingSince) => {
                change({ kind: 'edit', draft: { ...draft, trackingSince } });
              }}
            />
          </>
        ) : (
          <>
            <ListRow title="Name" value={driver.name} chevron={false} />
            <ListRow
              title="Employee number"
              value={driver.employeeNumber || 'None'}
              chevron={false}
            />
            <ListRow
              title="Tracking since"
              value={driver.trackingSince || 'Not recorded'}
              chevron={false}
            />
          </>
        )}
        <ListRow title="Status" value={STATUS_LABELS[driver.status]} chevron={false} />
        {driver.erasedAt ? (
          <ListRow title="Erased" value={dateTime(driver.erasedAt, zone)} chevron={false} />
        ) : null}
      </Group>
      <Refusal inset>{localError ?? save.error}</Refusal>
      {writable ? (
        <Inset gap={8}>
          <Button
            label="Save"
            busy={save.busy}
            disabled={!dirty}
            onPress={() => void saveDetails()}
          />
          <Button
            label="Mark as left"
            kind="danger"
            busy={save.busy}
            disabled={driver.status === 'left' || dirty}
            onPress={() => void markLeft()}
          />
        </Inset>
      ) : null}
    </>
  );
}
