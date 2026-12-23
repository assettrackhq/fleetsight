// The zone a signed-in person's days are read in, worked out here and nowhere else. A route that
// calls this is marked `readerZone` in the contract's table.
import { TIME_ZONE_HEADER } from '@routly/contract';
import type { Context } from 'hono';
import { readSettings } from '../domain/settings/index.js';
import { zoneNamed } from '../reports/day.js';
import type { Vars } from './kit.js';

/** The organization's zone when it has set one, else the one the browser sent, else UTC. */
export async function readerZones(
  c: Context<Vars>,
): Promise<{ readerTimezone: string; organizationTimezone: string | null }> {
  const { timezone, timezoneSet } = await readSettings();
  if (timezoneSet) return { readerTimezone: timezone, organizationTimezone: timezone };
  const sent = zoneNamed(c.req.header(TIME_ZONE_HEADER));
  return { readerTimezone: sent ?? 'UTC', organizationTimezone: null };
}

export const readerZone = async (c: Context<Vars>): Promise<string> =>
  (await readerZones(c)).readerTimezone;
