// The stand's own settings: a name and a zone that fit a Polish courier fleet, given its own
// name, so whoever is shown the stand signs in to a fleet that is not called after the install.
import { inArray } from 'drizzle-orm';
import { db } from '../db/client.js';
import { setting } from '../db/schema.js';
import { updateSettings } from '../domain/settings/index.js';

/** Leaves a stand somebody has already named or configured as they left it. */
export async function nameStand(): Promise<void> {
  // The raw rows: readSettings falls fleetName back to installName, so a configured stand looks
  // unnamed. Any of these stored means somebody, or an earlier run, has already set the stand up.
  const [set] = await db
    .select()
    .from(setting)
    .where(inArray(setting.key, ['fleetName', 'installName', 'timezone']));
  if (set) return;
  const saved = await updateSettings({
    fleetName: 'Wisła Kurier',
    timezone: 'Europe/Warsaw',
  });
  if ('error' in saved) throw new Error(`the demo settings: ${saved.error}`);
}
