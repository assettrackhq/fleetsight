// The zone a signed-in person's days are read in, worked out here and nowhere else. A route that
// calls this is marked `readerZone` in the contract's table.
import { TIME_ZONE_HEADER, zoneNamed } from '@routly/contract';
import type { Context } from 'hono';
import { readZone } from '../domain/settings/index.js';
import type { Vars } from './kit.js';

/** Person's valid zone, explicit organization's, valid browser hint, then UTC. */
export async function readerZones(
  c: Context<Vars>,
  personal?: string | null,
): Promise<{ readerTimezone: string; organizationTimezone: string | null }> {
  const { timezone, timezoneSet } = await readZone();
  const own = zoneNamed(personal) ?? null;
  const inherited = timezoneSet ? timezone : (zoneNamed(c.req.header(TIME_ZONE_HEADER)) ?? 'UTC');
  return { readerTimezone: own ?? inherited, organizationTimezone: timezoneSet ? timezone : null };
}

export const readerZone = async (c: Context<Vars>): Promise<string> =>
  (await readerZones(c, c.get('user')?.timezone)).readerTimezone;
