// A link to a clip for somebody with no account: what asking for one says, what the sharer is
// handed once, and what the recipient's page gets.
import { z } from 'zod';
import { answer, isoDate, paged } from '../primitives.js';
import { sensorSeries } from '../telemetry.js';
import { mediaRow } from './shapes.js';

/// How long a link lasts. Absent means the install's default.
export const shareBody = z
  .object({
    days: z.number().optional(),
    until: isoDate
      .optional()
      .describe('When the link stops working; wins over days. Up to the longest a link may last.'),
    ids: z
      .array(z.string())
      .optional()
      .describe('The cameras of the story to share; absent means the one file in the path.'),
    map: z.boolean().optional().describe("The unit's route over the files' time goes with them."),
    sensors: z.boolean().optional().describe('The sensor charts over that time go with them.'),
  })
  .meta({ id: 'ShareBody' });
export type ShareBody = z.infer<typeof shareBody>;

/// The one answer the password appears in: only a hash of it is kept.
export const shareMade = answer({
  id: z.string(),
  token: z.string(),
  password: z.string(),
  url: z.string(),
  expiresAt: isoDate,
}).meta({ id: 'ShareMade' });
export type ShareMade = z.infer<typeof shareMade>;

export const shareLink = answer({
  id: z.string(),
  token: z.string(),
  mediaId: z.string(),
  mediaIds: z.array(z.string()).describe('Every file the link opens.'),
  mediaName: z.string().describe('The file name the link was made under, which outlives a rename.'),
  createdBy: z.string(),
  createdAt: isoDate,
  expiresAt: isoDate,
  revokedAt: isoDate.nullable(),
  opens: z.number().int(),
}).meta({ id: 'ShareLink' });
export type ShareLink = z.infer<typeof shareLink>;

export const shares = answer({
  links: z.array(shareLink),
  ...paged,
  active: z.number().int().describe('Links neither revoked nor expired, over every page.'),
}).meta({ id: 'Shares' });
export type Shares = z.infer<typeof shares>;

export const openBody = z.object({ password: z.string() }).meta({ id: 'OpenBody' });

/// What the recipient's page is handed. There is no session behind it: the password is the door.
export const sharedClip = answer({
  media: mediaRow.describe('The first file, for a page that shows one.'),
  fileUrl: z.string(),
  files: z.array(answer({ media: mediaRow, fileUrl: z.string() }).meta({ id: 'SharedFile' })),
  map: z.boolean(),
  sensors: z.boolean(),
  series: sensorSeries
    .nullable()
    .describe('The route and the sensors over the files, as far as the link shares them.'),
  expiresAt: isoDate,
}).meta({ id: 'SharedClip' });
export type SharedClip = z.infer<typeof sharedClip>;
