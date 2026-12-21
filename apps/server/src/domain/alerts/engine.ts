// What saving, deleting and forgetting an alert all clear behind it. Not re-exported by index.ts.

import { eq } from 'drizzle-orm';
import { alertSlug } from '../../adapters/engine/index.js';
import { db } from '../../db/client.js';
import { alertFiring, calcState, interval } from '../../db/schema.js';

/// The firings an alert left, for a statement to name.
export const firingIdsOf = (id: string) =>
  db.select({ id: alertFiring.id }).from(alertFiring).where(eq(alertFiring.alertId, id));

/// What the engine holds for the alert's calculator on every unit, and with `intervals` the
/// episodes it wrote.
export async function dropEngine(id: string, intervals: boolean): Promise<void> {
  const slug = alertSlug(id);
  await db.delete(calcState).where(eq(calcState.name, `interval:${slug}`));
  if (intervals) await db.delete(interval).where(eq(interval.type, slug));
}
