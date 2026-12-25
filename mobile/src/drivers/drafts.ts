// Forms keep what a person typed and send only the fields that differ from the record on screen.
import type {
  AssignmentBody,
  AssignmentPatch,
  Driver,
  DriverAssignment,
  DriverBody,
  DriverIdent,
  DriverIdentBody,
  DriverPatch,
} from '@/api/schema';

export type DriverDraft = { name: string; employeeNumber: string; trackingSince: string };

export const blankDriver = (): DriverDraft => ({
  name: '',
  employeeNumber: '',
  trackingSince: '',
});

export const driverDraft = (driver: Driver): DriverDraft => ({
  name: driver.name,
  employeeNumber: driver.employeeNumber ?? '',
  trackingSince: driver.trackingSince ?? '',
});

const settledDriver = (draft: DriverDraft): DriverDraft => ({
  name: draft.name.trim(),
  employeeNumber: draft.employeeNumber.trim(),
  trackingSince: draft.trackingSince.trim(),
});

export const driverDirty = (draft: DriverDraft, base?: Driver): boolean => {
  const settled = settledDriver(draft);
  if (!base) {
    return settled.name !== '' || settled.employeeNumber !== '' || settled.trackingSince !== '';
  }
  return (
    settled.name !== base.name.trim() ||
    settled.employeeNumber !== (base.employeeNumber ?? '').trim() ||
    settled.trackingSince !== (base.trackingSince ?? '').trim()
  );
};

export const driverError = (draft: DriverDraft): string | null =>
  draft.name.trim() ? null : "Enter the driver's name.";

export type DriverPersonState = { base: Driver; draft: DriverDraft };
const sameDriver = (base: Driver, next: Driver) =>
  (Object.keys(base) as (keyof Driver)[]).every((key) => base[key] === next[key]);

export type DriverPersonEvent =
  | { kind: 'edit'; draft: DriverDraft }
  | { kind: 'adopt'; driver: Driver }
  | { kind: 'refresh'; driver: Driver; draft: DriverDraft };

export function driverPersonReducer(
  held: DriverPersonState,
  event: DriverPersonEvent,
): DriverPersonState {
  if (event.kind === 'edit') return { ...held, draft: event.draft };
  if (event.kind === 'adopt') return { base: event.driver, draft: driverDraft(event.driver) };
  // A refresh never overwrites a person's edits. Unchanged poll data retains its state identity.
  if (held.base === event.driver || sameDriver(held.base, event.driver)) return held;
  if (driverDirty(event.draft, held.base)) return held;
  return { base: event.driver, draft: driverDraft(event.driver) };
}

export const driverPatch = (draft: DriverDraft, base: Driver): DriverPatch | null => {
  const settled = settledDriver(draft);
  const patch: DriverPatch = {};
  if (settled.name !== base.name.trim()) patch.name = settled.name;
  if (settled.employeeNumber !== (base.employeeNumber ?? '').trim()) {
    patch.employeeNumber = settled.employeeNumber || null;
  }
  if (settled.trackingSince !== (base.trackingSince ?? '').trim()) {
    patch.trackingSince = settled.trackingSince || null;
  }
  return Object.keys(patch).length > 0 ? patch : null;
};

export const driverBody = (draft: DriverDraft): DriverBody => {
  const employeeNumber = draft.employeeNumber.trim();
  const trackingSince = draft.trackingSince.trim();
  return {
    name: draft.name.trim(),
    ...(employeeNumber ? { employeeNumber } : {}),
    ...(trackingSince ? { trackingSince } : {}),
  };
};

export type IdentDraft = {
  kind: DriverIdent['kind'];
  value: string;
  issuingState: string;
  expiresOn: string;
};

export const identDraft = (): IdentDraft => ({
  kind: 'tacho_card',
  value: '',
  issuingState: '',
  expiresOn: '',
});

export const identDirty = (draft: IdentDraft): boolean =>
  draft.kind !== 'tacho_card' ||
  draft.value !== '' ||
  draft.issuingState !== '' ||
  draft.expiresOn !== '';

export const identBody = (
  draft: IdentDraft,
): { body: DriverIdentBody | null; error: string | null } => {
  const value = draft.value.trim();
  if (!value) return { body: null, error: 'Enter the card or key value.' };
  if (draft.kind === 'tacho_card') {
    const issuingState = draft.issuingState.trim();
    if (!issuingState) {
      return {
        body: null,
        error: "A tachograph card needs its issuing state's sign, such as PL or D.",
      };
    }
    const expiresOn = draft.expiresOn.trim();
    return {
      body: { kind: draft.kind, value, issuingState, ...(expiresOn ? { expiresOn } : {}) },
      error: null,
    };
  }
  return { body: { kind: draft.kind, value }, error: null };
};

export type AssignmentDraft = { vehicleId: string; beganAt: string; endedAt: string };

export const assignmentDraft = (row?: DriverAssignment): AssignmentDraft => ({
  vehicleId: row?.vehicleId ?? '',
  beganAt: row?.beganAt ?? '',
  endedAt: row?.endedAt ?? '',
});

export const assignmentDirty = (draft: AssignmentDraft, base?: DriverAssignment): boolean => {
  const started = assignmentDraft(base);
  return (
    draft.vehicleId !== started.vehicleId ||
    draft.beganAt !== started.beganAt ||
    draft.endedAt !== started.endedAt
  );
};

export const assignmentBody = (
  draft: AssignmentDraft,
): { body: AssignmentBody | null; error: string | null } => {
  if (!draft.vehicleId) return { body: null, error: 'Choose a vehicle.' };
  const beganAt = draft.beganAt.trim();
  if (!beganAt) return { body: null, error: 'Enter when the assignment began.' };
  const endedAt = draft.endedAt.trim();
  return {
    body: { vehicleId: draft.vehicleId, beganAt, ...(endedAt ? { endedAt } : {}) },
    error: null,
  };
};

export const assignmentPatch = (
  draft: AssignmentDraft,
  base: DriverAssignment,
): AssignmentPatch | null => {
  const patch: AssignmentPatch = {};
  if (draft.beganAt !== base.beganAt) patch.beganAt = draft.beganAt.trim();
  if (draft.endedAt !== (base.endedAt ?? '')) patch.endedAt = draft.endedAt.trim() || null;
  return Object.keys(patch).length > 0 ? patch : null;
};
