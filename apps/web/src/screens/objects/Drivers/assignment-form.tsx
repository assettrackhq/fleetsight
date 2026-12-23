// The dialog behind a manual assignment: pick the vehicle and the span it was driven, or correct
// the span of one already there. The vehicle of an assignment is not changed; it is removed and added again.

import { useState } from 'react';
import {
  type AssignmentBody,
  type AssignmentPatch,
  api,
  type DriverAssignment,
  type Units,
  useLoad,
  useSend,
} from '@/api';
import { Button } from '@/components/ui/button';
import { Input, Row, Select } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { fromLocalInput, toLocalInput } from '@/domain/time';
import { m } from '@/paraglide/messages.js';

export function AssignmentForm({
  path,
  edit,
  onClose,
  onDone,
}: {
  /** `/drivers/{id}`. */
  path: string;
  /** The manual assignment being corrected; absent when one is added. */
  edit?: DriverAssignment;
  onClose: () => void;
  onDone: () => void;
}) {
  const { data: fleet, error: fleetFailed } = useLoad<Units>('/vehicles');
  const { send, busy, error } = useSend();
  const [vehicle, setVehicle] = useState(edit?.vehicleId ?? '');
  const [began, setBegan] = useState(edit ? toLocalInput(edit.beganAt) : '');
  const [ended, setEnded] = useState(edit?.endedAt ? toLocalInput(edit.endedAt) : '');

  const beganAt = fromLocalInput(began, edit?.beganAt);
  const endedAt = fromLocalInput(ended, edit?.endedAt);
  // An empty end is a current assignment; a half-typed one is not ready.
  const endReady = ended === '' || (endedAt !== null && beganAt !== null && endedAt > beganAt);
  const ready = beganAt !== null && endReady && (edit !== undefined || vehicle !== '');

  const save = async () => {
    if (!beganAt) return;
    const sent = edit
      ? await send(() =>
          api.patch<DriverAssignment>(`${path}/assignments/${encodeURIComponent(edit.id)}`, {
            beganAt,
            endedAt,
          } satisfies AssignmentPatch),
        )
      : await send(() =>
          api.post<DriverAssignment>(`${path}/assignments`, {
            vehicleId: vehicle,
            beganAt,
            endedAt,
          } satisfies AssignmentBody),
        );
    if (sent) onDone();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={
        edit ? m.objects_dialog_edit_assignment_title() : m.objects_dialog_new_assignment_title()
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" disabled={busy || !ready} onClick={() => void save()}>
            {m.common_button_save()}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) void save();
        }}
      >
        <Problem error={error ?? (edit ? null : fleetFailed)} />
        <Row label={m.common_term_unit()}>
          {edit ? (
            <Input disabled value={edit.vehicleName} />
          ) : (
            <Select
              value={vehicle}
              aria-label={m.common_term_unit()}
              onChange={(e) => setVehicle(e.currentTarget.value)}
            >
              <option value="">{m.objects_select_pick_unit()}</option>
              {(fleet?.vehicles ?? []).map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </Select>
          )}
        </Row>
        <Row label={m.objects_field_began()}>
          <Input
            type="datetime-local"
            value={began}
            onChange={(e) => setBegan(e.currentTarget.value)}
          />
        </Row>
        <Row label={m.objects_field_ended()} hint={m.objects_tip_assignment_ended()}>
          <Input
            type="datetime-local"
            value={ended}
            min={began}
            onChange={(e) => setEnded(e.currentTarget.value)}
          />
        </Row>
      </form>
    </Modal>
  );
}
