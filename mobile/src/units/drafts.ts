// Adding a unit keeps every typed field while the server refuses it and sends only filled fields.
import { type NewUnit, PROTOCOL_NAMES, UNIT_PROTOCOLS } from '@/api/schema';

export { PROTOCOL_NAMES, UNIT_PROTOCOLS };
export type UnitProtocol = NonNullable<NewUnit['protocol']>;

export type NewUnitDraft = {
  name: string;
  ident: string;
  plate: string;
  model: string;
  protocol?: UnitProtocol;
  cameraChannels?: number | null;
};

export const blankNewUnit = (): NewUnitDraft => ({
  name: '',
  ident: '',
  plate: '',
  model: '',
});

export const newUnitDirty = (draft: NewUnitDraft): boolean =>
  [draft.name, draft.ident, draft.plate, draft.model].some((value) => value.trim() !== '') ||
  draft.protocol !== undefined ||
  draft.cameraChannels !== undefined;

export const newUnitError = (draft: NewUnitDraft): string | null => {
  if (!draft.name.trim()) return "Enter the unit's name.";
  if (!draft.ident.trim()) return 'Enter the device ID.';
  return null;
};

export function newUnitBody(draft: NewUnitDraft): { body: NewUnit | null; error: string | null } {
  const required = newUnitError(draft);
  if (required) return { body: null, error: required };
  if (
    draft.cameraChannels !== undefined &&
    draft.cameraChannels !== null &&
    (!Number.isInteger(draft.cameraChannels) ||
      draft.cameraChannels < 1 ||
      draft.cameraChannels > 16)
  ) {
    return { body: null, error: 'Camera channels must be 1 to 16, or no camera.' };
  }
  if (draft.protocol !== undefined && !UNIT_PROTOCOLS.includes(draft.protocol)) {
    return { body: null, error: 'Choose a supported protocol.' };
  }
  const name = draft.name.trim();
  const ident = draft.ident.trim();
  const plate = draft.plate.trim();
  const model = draft.model.trim();
  // Optional blanks are absent, not empty strings; an explicit null means no camera.
  const body: NewUnit = {
    name,
    ident,
    ...(plate ? { plate } : {}),
    ...(model ? { model } : {}),
    ...(draft.protocol !== undefined ? { protocol: draft.protocol } : {}),
    ...(draft.cameraChannels !== undefined ? { cameraChannels: draft.cameraChannels } : {}),
  };
  return { body, error: null };
}
