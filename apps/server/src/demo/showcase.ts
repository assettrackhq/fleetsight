// What a team that has used the stand for a fortnight keeps: a dashboard taken from the catalogue
// and a clip handed to somebody outside. One of each, so the screens that list them are not empty.
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/client.js';
import { event, media, type User } from '../db/schema.js';
import {
  getTemplate,
  listDashboards,
  saveDashboard,
  templateDefinition,
} from '../domain/dashboards/index.js';
import { listClipLinks, shareClip } from '../domain/media/index.js';
import { installZone } from '../domain/settings/index.js';

const TEMPLATE = 'safety-week';
const SHARE_DAYS = 7;

export async function keepShowcase(by: User, vehicleIds: string[]): Promise<void> {
  const actor = { id: by.id, name: by.name };
  if ((await listDashboards(by.id)).length === 0) {
    const template = getTemplate(TEMPLATE)!;
    const saved = await saveDashboard(
      template.name,
      templateDefinition(template, await installZone()),
      actor,
    );
    if ('error' in saved) throw new Error(`the demo dashboard: ${saved.error}`);
  }
  if ((await listClipLinks({ offset: 0, limit: 1 })).rows.length > 0) return;
  /// The stand's newest closed card with a clip: the one a manager would send to the driver's boss.
  const clip = (
    await db
      .select({ id: media.id })
      .from(media)
      .innerJoin(event, eq(event.id, media.eventId))
      .where(and(inArray(event.vehicleId, vehicleIds), eq(event.reviewStatus, 'done')))
      .orderBy(desc(event.occurredAt), asc(media.channel))
      .limit(1)
  )[0];
  if (!clip) return;
  const shared = await shareClip(clip.id, { days: SHARE_DAYS }, actor);
  if (!shared || 'error' in shared) throw new Error(`the demo link: ${shared?.error}`);
}
