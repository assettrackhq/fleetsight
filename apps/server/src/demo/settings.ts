// The stand's own settings: a name and a zone that fit a Polish courier fleet, and the brand setup
// marked done, so whoever is shown the stand signs in to the fleet rather than to a wizard.
import { readSettings, updateSettings } from '../domain/settings/index.js';

/** Leaves a stand somebody has already named, or set up, as they left it. */
export async function nameStand(): Promise<void> {
  if ((await readSettings()).brandSetUp) return;
  const saved = await updateSettings({
    fleetName: 'Wisła Kurier',
    timezone: 'Europe/Warsaw',
    brandSetUp: true,
  });
  if ('error' in saved) throw new Error(`the demo settings: ${saved.error}`);
}
