// Whether this person may add units here: an owner may, unless the install's provider adds them.
// Unknown until settings load, so nothing is offered that a moment later would be refused.
import type { Settings } from '@/api';

export const mayAddUnits = (
  mayWrite: boolean,
  settings: Pick<Settings, 'unitsLocked'> | null | undefined,
): boolean => mayWrite && settings?.unitsLocked === false;
