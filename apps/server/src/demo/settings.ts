// The stand's own settings: a name and a zone that fit a Polish courier fleet, given its own
// name, so whoever is shown the stand signs in to a fleet that is not called after the install.
import { readSettings, updateSettings } from '../domain/settings/index.js';

/** Leaves a stand somebody has already named as they left it. */
export async function nameStand(): Promise<void> {
  const now = await readSettings();
  if (now.fleetName !== now.installName) return;
  const saved = await updateSettings({
    fleetName: 'Wisła Kurier',
    timezone: 'Europe/Warsaw',
  });
  if ('error' in saved) throw new Error(`the demo settings: ${saved.error}`);
}
