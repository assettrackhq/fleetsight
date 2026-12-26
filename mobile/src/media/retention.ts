import type { Held, MediaItem, MediaRow, Released } from '@/api/schema';
import { dateTime } from '@/lib/format';

export type MediaVisibility = 'all' | 'held';

export const mediaFiles = (item: MediaItem): MediaRow[] =>
  item.parts?.length ? item.parts : [item];

export const fileLabel = (file: MediaRow) =>
  `${file.ident}${file.channel === null ? '' : ` · Channel ${file.channel}`}`;

/** An elapsed timestamp is not an active hold, even before the retention sweep catches up. */
export const heldNow = (file: MediaRow, now = Date.now()) =>
  file.heldUntil !== null && Date.parse(file.heldUntil) > now;

export const storyHeld = (item: MediaItem, now = Date.now()) =>
  mediaFiles(item).some((file) => heldNow(file, now));

export const visibleMedia = (rows: MediaItem[], visibility: MediaVisibility, now = Date.now()) =>
  visibility === 'held' ? rows.filter((item) => storyHeld(item, now)) : rows;

/** Apply the returned story but never erase an unexplained omission from an earlier full list. */
export function applyReturnedMedia(before: MediaItem, returned: MediaItem) {
  const previous = before.parts;
  if (!previous?.length) return { item: returned, missing: [] as MediaRow[] };
  const incoming: MediaRow[] = returned.parts?.length ? returned.parts : [returned];
  const byId = new Map(incoming.map((file) => [file.id, file]));
  const missing = previous.filter((file) => !byId.has(file.id));
  if (missing.length === 0) return { item: returned, missing };
  const oldIds = new Set(previous.map((file) => file.id));
  const parts = [
    ...previous.map((file) => byId.get(file.id) ?? file),
    ...incoming.filter((file) => !oldIds.has(file.id)),
  ];
  return { item: { ...returned, parts }, missing };
}

/** The follow-up snapshot is not per-file proof that an omitted file was held, released or gone. */
export const missingMessage = (missing: MediaRow[]) =>
  missing.length > 0
    ? ` Not in the follow-up read: ${missing.map(fileLabel).join(', ')}; their last shown details were retained.`
    : '';

/**
 * The hold answer is aggregate: a known gone file explains a skip only when the counts identify
 * that exact set. Otherwise the message names the ambiguity instead of guessing which files held.
 */
export function holdMessage(files: MediaRow[], answer: Held, zone?: string): string {
  const until = dateTime(answer.heldUntil, zone);
  const missing = Math.max(0, files.length - answer.held - answer.skipped);
  const gone = files.filter((file) => file.status === 'gone');
  const identified = answer.skipped > 0 && gone.length === answer.skipped;
  const skipped = identified
    ? ` Skipped ${gone.map(fileLabel).join(', ')}: already gone.`
    : answer.skipped > 0
      ? ` Skipped ${answer.skipped}; the install did not identify which.`
      : '';
  const absent =
    missing > 0 ? ` No result for ${missing}; the install did not identify which.` : '';
  return `Held ${answer.held} of ${files.length} files until ${until}.${skipped}${absent}`;
}

/** A zero or partial release is never presented as if every displayed hold had been cleared. */
export function releaseMessage(files: MediaRow[], answer: Released): string {
  const before = files.filter((file) => file.heldUntil !== null).length;
  const remaining = Math.max(0, before - answer.released);
  return `Released ${answer.released} of ${before} holds.${
    remaining > 0
      ? ` ${remaining} ${remaining === 1 ? 'was' : 'were'} not confirmed; the install did not identify which.`
      : ''
  }`;
}
