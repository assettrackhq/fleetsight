// A driver's assignments: paged history, manual add/correct/end/delete, and read-only evidence
// from tachograph, identifier and app sources.
import { useState } from 'react';
import { useLoad, usePoll, useSend } from '@/api/hooks';
import type { DriverAssignment } from '@/api/schema';
import { useSession } from '@/api/session';
import { LIMITS } from '@/config/limits';
import { feel } from '@/lib/feel';
import { dateTime } from '@/lib/format';
import { usePaged, usePaging } from '@/lib/pages';
import { useUnsavedChanges } from '@/navigation/unsaved';
import { ask, Button, Chips, Group, Inset, ListRow, Refusal, RowField } from '@/ui';
import { assignmentBody, assignmentDirty, assignmentDraft, assignmentPatch } from './drafts';
import { assignmentRange, SOURCE_LABELS } from './labels';

type Form = { mode: 'add' } | { mode: 'edit'; row: DriverAssignment } | null;

export function DriverAssignments({ driverId, canWrite }: { driverId: string; canWrite: boolean }) {
  const { readerTimezone } = useSession();
  const zone = readerTimezone ?? undefined;
  const paging = usePaging('');
  const load = usePoll('/v1/drivers/{id}/assignments', {
    params: { id: driverId },
    query: { page: String(paging.page), pageSize: String(LIMITS.pageSize) },
  });
  const { rows, more, pulling, reload, next } = usePaged(
    paging,
    load,
    (answer) => answer.assignments,
    (row) => row.id,
  );
  const units = useLoad('/v1/vehicles', { skip: !canWrite });
  const post = useSend('post', '/v1/drivers/{id}/assignments');
  const patch = useSend('patch', '/v1/drivers/{id}/assignments/{assignmentId}');
  const remove = useSend('delete', '/v1/drivers/{id}/assignments/{assignmentId}');
  const [form, setForm] = useState<Form>(null);
  const [draft, setDraft] = useState(assignmentDraft);
  const [localError, setLocalError] = useState<string | null>(null);
  const dirty =
    form !== null && assignmentDirty(draft, form.mode === 'edit' ? form.row : undefined);
  const leave = useUnsavedChanges(dirty);
  const vehicles = units.data?.vehicles ?? [];

  const openAdd = () => {
    setDraft({ ...assignmentDraft(), beganAt: new Date().toISOString() });
    setLocalError(null);
    setForm({ mode: 'add' });
  };

  const openEdit = (row: DriverAssignment) => {
    setDraft(assignmentDraft(row));
    setLocalError(null);
    setForm({ mode: 'edit', row });
  };

  const close = () => leave(() => setForm(null));

  const save = async () => {
    if (!form) return;
    if (draft.beganAt.trim() === '') {
      setLocalError('Enter when the assignment began.');
      return;
    }
    if (form.mode === 'add') {
      const parsed = assignmentBody(draft);
      if (!parsed.body) {
        setLocalError(parsed.error);
        return;
      }
      setLocalError(null);
      const answer = await post.send({ params: { id: driverId }, body: parsed.body });
      if (answer === null) return feel.refused();
      feel.done();
      setForm(null);
      reload();
      return;
    }
    const changes = assignmentPatch(draft, form.row);
    if (!changes) {
      setLocalError('Change the start or end time first.');
      return;
    }
    setLocalError(null);
    const answer = await patch.send({
      params: { id: driverId, assignmentId: form.row.id },
      body: changes,
    });
    if (answer === null) return feel.refused();
    feel.done();
    setForm(null);
    reload();
  };

  const endNow = async (row: DriverAssignment) => {
    setLocalError(null);
    const answer = await patch.send({
      params: { id: driverId, assignmentId: row.id },
      body: { endedAt: new Date().toISOString() },
    });
    if (answer === null) return feel.refused();
    feel.done();
    setForm(null);
    reload();
  };

  const askRemove = (row: DriverAssignment) => {
    ask(
      'Delete this manual assignment?',
      [{ label: 'Delete assignment', destructive: true }],
      (at) => {
        if (at === 0) void removeRow(row);
      },
      'The assignment is removed from this driver.',
    );
  };

  const removeRow = async (row: DriverAssignment) => {
    setLocalError(null);
    const answer = await remove.send({ params: { id: driverId, assignmentId: row.id } });
    if (answer === null) return feel.refused();
    feel.done();
    setForm(null);
    reload();
  };

  return (
    <>
      <Group
        title="Assignments"
        note="Assignments from a tachograph, identifier or app are evidence and are read-only here."
      >
        {rows.length ? (
          rows.map((row) => {
            const manual = row.source === 'manual';
            const source = SOURCE_LABELS[row.source];
            return (
              <ListRow
                key={row.id}
                title={row.vehicleName}
                subtitle={assignmentRange(row, (iso) => dateTime(iso, zone))}
                value={manual ? source : `${source} · read-only`}
                chevron={manual && canWrite}
                onPress={manual && canWrite ? () => openEdit(row) : undefined}
              />
            );
          })
        ) : (
          <ListRow title="No assignments recorded" chevron={false} />
        )}
      </Group>
      <Refusal inset>{load.error}</Refusal>
      {more ? (
        <Inset>
          <Button label="Load more assignments" kind="tinted" busy={pulling} onPress={next} />
        </Inset>
      ) : null}
      {canWrite && !form ? (
        <Inset>
          <Button label="Add manual assignment" kind="tinted" onPress={openAdd} />
        </Inset>
      ) : null}
      {form ? (
        <>
          <Group title={form.mode === 'add' ? 'New manual assignment' : 'Correct assignment'}>
            {form.mode === 'edit' ? (
              <ListRow title="Vehicle" value={form.row.vehicleName} chevron={false} />
            ) : (
              <>
                <ListRow
                  title="Vehicle"
                  value={
                    vehicles.find((vehicle) => vehicle.id === draft.vehicleId)?.name ??
                    'Choose below'
                  }
                  chevron={false}
                />
                {vehicles.length > 0 ? (
                  <Inset gap={8}>
                    <Chips
                      choices={vehicles.map((vehicle) => ({
                        value: vehicle.id,
                        label: vehicle.name,
                      }))}
                      chosen={draft.vehicleId || null}
                      onChoose={(vehicleId) =>
                        setDraft((held) => ({ ...held, vehicleId: vehicleId ?? '' }))
                      }
                      label="Vehicle"
                    />
                  </Inset>
                ) : null}
              </>
            )}
            <RowField
              label="Began at"
              value={draft.beganAt}
              placeholder="2026-12-25T08:00:00.000Z"
              onChangeText={(beganAt) => setDraft((held) => ({ ...held, beganAt }))}
            />
            <RowField
              label="Ended at"
              value={draft.endedAt}
              placeholder="Empty while current"
              onChangeText={(endedAt) => setDraft((held) => ({ ...held, endedAt }))}
            />
          </Group>
          <Refusal inset>
            {localError ?? post.error ?? patch.error ?? remove.error ?? units.error}
          </Refusal>
          <Inset gap={8}>
            <Button
              label={form.mode === 'add' ? 'Add assignment' : 'Save assignment'}
              busy={post.busy || patch.busy}
              onPress={() => void save()}
            />
            {form.mode === 'edit' && form.row.endedAt === null ? (
              <Button
                label="End now"
                kind="tinted"
                busy={patch.busy}
                onPress={() => void endNow(form.row)}
              />
            ) : null}
            {form.mode === 'edit' ? (
              <Button label="Delete assignment" kind="danger" onPress={() => askRemove(form.row)} />
            ) : null}
            <Button label="Cancel" kind="plain" onPress={close} />
          </Inset>
        </>
      ) : null}
    </>
  );
}
